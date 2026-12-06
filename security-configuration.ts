import type { Baseline } from "./baseline.ts";
import { list, matches, send, type Plan, type Repository } from "./github-client.ts";

type Configuration = { id: number; name: string; target_type: string };
type Default = { default_for_new_repos: string; configuration: { id: number } };
type Attachment = { status: string; repository: { id: number } };

const attachedStatuses = ["attached", "attaching", "enforced", "updating"];

export function planSecurityConfiguration(baseline: Baseline, repositories: Repository[]): Plan {
  const { definition, defaultForNewRepositories } = baseline.securityConfiguration;
  const endpoint = `orgs/${baseline.organization}/code-security/configurations`;
  const managed = list<Configuration>(`${endpoint}?per_page=100`).filter(
    (configuration) =>
      configuration.target_type === "organization" && configuration.name === definition.name,
  );
  if (managed.length > 1) {
    throw new Error(`Multiple security configurations named "${definition.name}"`);
  }

  const plan: Plan = { changes: [], notes: [] };
  const current = managed[0];
  // Assigned by the create change so the later changes can target the new configuration.
  let id = current?.id;
  if (!current) {
    plan.changes.push({
      description: `Create security configuration "${definition.name}"`,
      apply: () => {
        id = send<Configuration>("POST", endpoint, definition).id;
      },
    });
  } else if (!matches(definition, current)) {
    plan.changes.push({
      description: `Update security configuration "${definition.name}"`,
      apply: () => send("PATCH", `${endpoint}/${id}`, definition),
    });
  }

  const currentDefault = current
    ? (list<Default>(`${endpoint}/defaults`).find((entry) => entry.configuration.id === id)
        ?.default_for_new_repos ?? "none")
    : "none";
  if (currentDefault !== defaultForNewRepositories) {
    plan.changes.push({
      description: `Make the security configuration the default for new repositories (${defaultForNewRepositories})`,
      apply: () =>
        send("PUT", `${endpoint}/${id}/defaults`, {
          default_for_new_repos: defaultForNewRepositories,
        }),
    });
  }

  const attached = new Set(
    current
      ? list<Attachment>(`${endpoint}/${id}/repositories?per_page=100`)
          .filter((attachment) => attachedStatuses.includes(attachment.status))
          .map((attachment) => attachment.repository.id)
      : [],
  );
  const missing = repositories.filter((repo) => !attached.has(repo.databaseId));
  if (missing.length) {
    plan.changes.push({
      description: `Attach the security configuration to ${missing.map((repo) => repo.name).join(", ")}`,
      apply: () =>
        send("POST", `${endpoint}/${id}/attach`, {
          scope: "selected",
          selected_repository_ids: missing.map((repo) => repo.databaseId),
        }),
    });
  }
  return plan;
}
