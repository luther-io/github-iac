import { baseline } from "./baseline.ts";
import { listRepositories, type Plan } from "./github-client.ts";
import { planOrganizationRuleset } from "./organization-ruleset.ts";
import { planRepositorySettings } from "./repository-settings.ts";
import { planSecurityConfiguration } from "./security-configuration.ts";

function main() {
  const [mode = "plan", name, ...extra] = process.argv.slice(2);
  if (!["plan", "apply"].includes(mode) || extra.length) {
    throw new Error("Usage: node github.ts [plan|apply] [repository-name]");
  }

  const { organization } = baseline;
  const active = listRepositories(organization)
    .filter((repo) => !repo.isArchived && !repo.isDisabled)
    .sort((left, right) => left.name.localeCompare(right.name));
  const selected = active.filter((repo) => !name || repo.name === name);
  if (!selected.length) {
    throw new Error(
      name
        ? `Active repository not found: ${organization}/${name}`
        : `No active repositories found in ${organization}`,
    );
  }
  const unmanageable = selected.filter((repo) => repo.viewerPermission !== "ADMIN");
  if (unmanageable.length) {
    throw new Error(
      `Repository admin access is required: ${unmanageable.map((repo) => repo.name).join(", ")}`,
    );
  }

  // Organization-wide rules are skipped when piloting a single repository.
  const sections: ({ title: string } & Plan)[] = [
    ...(name
      ? []
      : [
          { title: "Organization ruleset", ...planOrganizationRuleset(baseline, active) },
          { title: "Security configuration", ...planSecurityConfiguration(baseline, active) },
        ]),
    ...selected.map((repo) => ({ title: repo.name, ...planRepositorySettings(baseline, repo) })),
  ];
  for (const section of sections) {
    console.log(section.title);
    for (const change of section.changes) console.log(`  Plan: ${change.description}`);
    for (const note of section.notes) console.log(`  Note: ${note}`);
    if (!section.changes.length && !section.notes.length) console.log("  No changes");
  }

  const changes = sections.flatMap((section) => section.changes);
  if (mode === "apply") {
    for (const change of changes) {
      change.apply();
      console.log(`Applied: ${change.description}`);
    }
  }
  console.log(
    `\n${changes.length} change(s) ${mode === "apply" ? "applied" : "planned"} across ${selected.length} repositor${selected.length === 1 ? "y" : "ies"}.`,
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
