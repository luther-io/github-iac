import type { Baseline } from "./baseline.ts";
import { github, matches, send, type Plan, type Repository } from "./github-client.ts";

export function planRepositorySettings(baseline: Baseline, repo: Repository): Plan {
  const plan: Plan = { changes: [], notes: [] };
  const endpoint = `repos/${baseline.organization}/${repo.name}`;
  const actual = github<Record<string, unknown>>([endpoint]);
  const drift = Object.entries(baseline.repositorySettings).filter(
    ([key, value]) => !matches(value, actual[key]),
  );

  if (drift.length) {
    plan.changes.push({
      description: `Set ${drift.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(", ")}`,
      apply: () => send("PATCH", endpoint, Object.fromEntries(drift)),
    });
  }
  if (repo.dependabot) {
    plan.notes.push("Dependabot version-update config exists on the default branch");
  }
  return plan;
}
