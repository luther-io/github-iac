import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

const organization = "luther-io";
const baseline = {
  name: "luther-io IaC: default branch",
  target: "branch",
  enforcement: "active",
  bypass_actors: [],
  conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
  rules: [
    { type: "deletion" },
    { type: "non_fast_forward" },
    { type: "required_signatures" },
    {
      type: "pull_request",
      parameters: {
        required_approving_review_count: 0,
        dismiss_stale_reviews_on_push: false,
        require_code_owner_review: false,
        require_last_push_approval: false,
        required_review_thread_resolution: false,
        allowed_merge_methods: ["merge", "squash", "rebase"],
      },
    },
  ],
};

type Repository = {
  name: string;
  visibility: "PUBLIC" | "PRIVATE" | "INTERNAL";
  viewerPermission: string;
  isArchived: boolean;
  isDisabled: boolean;
  isEmpty: boolean;
  isFork: boolean;
  hasVulnerabilityAlertsEnabled: boolean;
  deleteBranchOnMerge: boolean;
  defaultBranchRef: { branchProtectionRule: { id: string } | null } | null;
  dependabot: { __typename: string } | null;
};

type Ruleset = {
  id: number;
  name: string;
  source_type: "Repository" | "Organization" | "Enterprise";
  source: string;
  target: string;
  enforcement: string;
  conditions: typeof baseline.conditions;
  rules: { type: string; parameters?: Record<string, unknown> }[];
  bypass_actors: unknown[];
};

type Change = {
  description: string;
  method: "PATCH" | "POST" | "PUT" | "DELETE";
  endpoint: string;
  body?: object;
};

function github<T>(args: string[], body?: object): T {
  const result = spawnSync("gh", ["api", "--hostname", "github.com", ...args], {
    encoding: "utf8",
    input: body === undefined ? undefined : JSON.stringify(body),
    timeout: 30_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${args[0]}: ${result.stderr.trim() || `gh exited with status ${result.status}`}`,
    );
  }
  return (result.stdout.trim() ? JSON.parse(result.stdout) : undefined) as T;
}

function listRepositories(): Repository[] {
  type Page = { data: { organization: { repositories: { nodes: Repository[] } } } };
  const pages = github<Page[]>([
    "graphql",
    "--paginate",
    "--slurp",
    "-f",
    `query=
    query($endCursor: String) {
      organization(login: "${organization}") {
        repositories(first: 100, after: $endCursor) {
          nodes {
            name visibility viewerPermission isArchived isDisabled isEmpty isFork
            hasVulnerabilityAlertsEnabled deleteBranchOnMerge
            defaultBranchRef { branchProtectionRule { id } }
            dependabot: object(expression: "HEAD:.github/dependabot.yml") { __typename }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  `,
  ]);
  return pages.flatMap((page) => page.data.organization.repositories.nodes);
}

function normalizedRules(rules: Ruleset["rules"]) {
  return rules
    .map(({ type, parameters }) => {
      const managedParameters = baseline.rules.find((rule) => rule.type === type)?.parameters;
      if (!managedParameters) return { type };

      // GitHub includes additional default parameters and may reorder merge methods.
      return {
        type,
        parameters: Object.fromEntries(
          Object.keys(managedParameters).map((key) => {
            const value = parameters?.[key];
            return [key, Array.isArray(value) ? [...value].sort() : value];
          }),
        ),
      };
    })
    .sort((left, right) => left.type.localeCompare(right.type));
}

function matchesBaseline(ruleset: Ruleset): boolean {
  return (
    ruleset.target === baseline.target &&
    ruleset.enforcement === baseline.enforcement &&
    ruleset.bypass_actors?.length === 0 &&
    isDeepStrictEqual(ruleset.conditions, baseline.conditions) &&
    isDeepStrictEqual(normalizedRules(ruleset.rules), normalizedRules(baseline.rules))
  );
}

function planRepository(repo: Repository) {
  const changes: Change[] = [];
  const notes: string[] = [];
  if (repo.isArchived || repo.isDisabled) {
    return { changes, notes: ["Repository is archived or disabled; skipped"] };
  }
  if (repo.viewerPermission !== "ADMIN") {
    throw new Error(`${repo.name}: repository admin access is required`);
  }

  const endpoint = `repos/${organization}/${repo.name}`;
  const securityUpdates = github<{ enabled: boolean }>([`${endpoint}/automated-security-fixes`]);

  if (!repo.hasVulnerabilityAlertsEnabled) {
    changes.push({
      description: "Enable Dependabot alerts",
      method: "PUT",
      endpoint: `${endpoint}/vulnerability-alerts`,
    });
  }
  if (securityUpdates.enabled) {
    changes.push({
      description: "Disable Dependabot security update PRs",
      method: "DELETE",
      endpoint: `${endpoint}/automated-security-fixes`,
    });
  }
  if (!repo.deleteBranchOnMerge) {
    changes.push({
      description: "Delete head branches after merging PRs",
      method: "PATCH",
      endpoint,
      body: { delete_branch_on_merge: true },
    });
  }
  if (repo.dependabot) {
    notes.push("Dependabot version-update config exists on the default branch");
  }

  if (repo.isFork) {
    notes.push("Branch ruleset skipped for upstream fork syncing");
  } else if (repo.isEmpty) {
    notes.push("Branch ruleset deferred until the first commit");
  } else {
    let pages: Ruleset[][];
    try {
      pages = github<Ruleset[][]>([
        `${endpoint}/rulesets?includes_parents=true&per_page=100`,
        "--paginate",
        "--slurp",
      ]);
    } catch (error) {
      if (
        repo.visibility !== "PUBLIC" &&
        error instanceof Error &&
        /Upgrade to .* or make this repository public to enable this feature\. \(HTTP 403\)/.test(
          error.message,
        )
      ) {
        notes.push("Branch ruleset unavailable on the current GitHub plan");
        return { changes, notes };
      }
      throw error;
    }

    const rulesets = pages.flat();
    const inherited = rulesets.some(
      (ruleset) =>
        ruleset.source_type === "Organization" &&
        ruleset.source.toLowerCase() === organization &&
        ruleset.name === baseline.name &&
        ruleset.target === baseline.target &&
        ruleset.enforcement === "active",
    );
    if (inherited) {
      notes.push("Default-branch ruleset inherited from the organization");
      return { changes, notes };
    }

    const managed = rulesets.filter(
      (ruleset) => ruleset.source_type === "Repository" && ruleset.name === baseline.name,
    );
    if (managed.length > 1) {
      throw new Error(`${repo.name}: multiple rulesets named "${baseline.name}"`);
    }
    if (rulesets.length > managed.length || repo.defaultBranchRef?.branchProtectionRule) {
      notes.push("Existing branch protection may enforce additional rules");
    }

    const current = managed[0];
    if (!current || !matchesBaseline(github<Ruleset>([`${endpoint}/rulesets/${current.id}`]))) {
      changes.push({
        description: `${current ? "Update" : "Create"} default-branch ruleset (PR and signed commits required, block force-push and deletion)`,
        method: current ? "PUT" : "POST",
        endpoint: current ? `${endpoint}/rulesets/${current.id}` : `${endpoint}/rulesets`,
        body: baseline,
      });
    }
  }
  return { changes, notes };
}

function main() {
  const [mode = "plan", name, ...extra] = process.argv.slice(2);
  if (mode === "org-ruleset" && name === undefined) {
    const forks = listRepositories()
      .filter((repo) => repo.isFork)
      .map((repo) => repo.name)
      .sort();
    const ruleset = {
      ...baseline,
      conditions: {
        ...baseline.conditions,
        repository_name: { include: ["~ALL"], exclude: forks, protected: false },
      },
    };
    console.log(JSON.stringify(ruleset, null, 2));
    return;
  }
  if (!["plan", "apply"].includes(mode) || extra.length) {
    throw new Error("Usage: node github.ts [plan|apply] [repository-name] | org-ruleset");
  }

  const repositories = listRepositories().filter((repo) => !name || repo.name === name);
  if (!repositories.length) {
    throw new Error(
      name ? `Repository not found: ${organization}/${name}` : "No repositories found",
    );
  }

  const plan = repositories
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((repo) => ({
      name: repo.name,
      ...planRepository(repo),
    }));
  for (const repo of plan) {
    console.log(repo.name);
    for (const change of repo.changes) console.log(`  Plan: ${change.description}`);
    for (const note of repo.notes) console.log(`  Note: ${note}`);
    if (!repo.changes.length && !repo.notes.length) console.log("  No changes");
  }

  const changes = plan.flatMap((repo) => repo.changes);
  if (mode === "apply") {
    for (const { endpoint, method, body } of changes) {
      github([endpoint, "--method", method, ...(body === undefined ? [] : ["--input", "-"])], body);
    }
  }
  console.log(
    `\n${changes.length} change(s) ${mode === "apply" ? "applied" : "planned"} across ${plan.length} repositor${plan.length === 1 ? "y" : "ies"}.`,
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
