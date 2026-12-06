import type { Baseline } from "./baseline.ts";
import { github, list, matches, send, type Plan, type Repository } from "./github-client.ts";

type RulesetSummary = { id: number; name: string; source_type: string };

export function planOrganizationRuleset(baseline: Baseline, repositories: Repository[]): Plan {
  const { definition, excludeForks } = baseline.ruleset;
  const forks = excludeForks ? repositories.filter((repo) => repo.isFork).map((repo) => repo.name) : [];
  const repositoryName = definition.conditions.repository_name;
  const desired = {
    ...definition,
    conditions: {
      ...definition.conditions,
      repository_name: {
        ...repositoryName,
        exclude: [...new Set([...repositoryName.exclude, ...forks])].sort(),
      },
    },
  };

  const endpoint = `orgs/${baseline.organization}/rulesets`;
  const managed = list<RulesetSummary>(`${endpoint}?per_page=100`).filter(
    (ruleset) => ruleset.source_type === "Organization" && ruleset.name === definition.name,
  );
  if (managed.length > 1) {
    throw new Error(`Multiple organization rulesets named "${definition.name}"`);
  }

  const plan: Plan = { changes: [], notes: [] };
  if (forks.length) plan.notes.push(`Forks excluded for upstream syncing: ${forks.sort().join(", ")}`);

  const current = managed[0];
  if (!current) {
    plan.changes.push({
      description: `Create organization ruleset "${definition.name}"`,
      apply: () => send("POST", endpoint, desired),
    });
  } else if (!matches(desired, github([`${endpoint}/${current.id}`]))) {
    plan.changes.push({
      description: `Update organization ruleset "${definition.name}"`,
      apply: () => send("PUT", `${endpoint}/${current.id}`, desired),
    });
  }
  return plan;
}
