# luther-io GitHub settings

`github.ts` reconciles the GitHub settings for [luther-io](https://github.com/luther-io) with [`baseline.json`](baseline.json). Each run compares the file directly with GitHub. There are no state files.

## Baseline

All rules live in [`baseline.json`](baseline.json). To reuse this for another organization, change `organization` and the names in that file.

- `ruleset.definition` is an organization ruleset in [GitHub's own format](https://docs.github.com/en/rest/orgs/rules). On the default branch of every repository it requires signed commits and a pull request with zero approvals, and blocks force-pushes and branch deletion. Merge commits and squash merges are allowed; rebase merges are not, because GitHub cannot sign them. It also requests a Copilot code review on every pull request, including drafts, and again on each push. Copilot reviews only pull requests whose author has Copilot code review access.
- `ruleset.excludeForks` excludes forks from the ruleset so they can sync upstream. The list of forks is recomputed on every run.
- `securityConfiguration.definition` is an organization [security configuration](https://docs.github.com/en/rest/code-security/configurations). It enables Dependabot alerts, secret scanning and push protection, and disables Dependabot security update PRs to match the [shared Renovate policy](https://github.com/luther-io/renovate-config). It is attached to every active repository and made the default for new ones. Secret scanning is free on public repositories; on a private repository it is the paid Secret Protection add-on. Features set to `not_set` are left as each repository has them.
- `repositorySettings` are fields of the [repository update API](https://docs.github.com/en/rest/repos/repos#update-a-repository), applied to every active repository: delete head branches after merging, disallow rebase merging, and turn off wikis, discussions and projects.

Rulesets and branch protections that are not named in the file stay in place and can be stricter. Archived and disabled repositories are skipped. The plan reports existing `.github/dependabot.yml` files; remove them in the source repository if migrating version-update PRs to Renovate.

Organization rulesets cover private repositories on GitHub Team and above. On GitHub Free they are not available.

## Automatic sync

1. Put this directory in a repository in `luther-io` with the [sync workflow](.github/workflows/reconcile.yml) on its default branch. GitHub disables scheduled workflows in a public repository after 60 days without repository activity; re-enable the workflow in Actions if that happens.
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) owned by `luther-io` with **All repositories** access, organization permission **Administration: Read and write**, and repository permissions **Administration: Read and write** and **Contents: Read-only**. Add it as the `IAC_REPO_TOKEN` Actions secret in the IaC repository.
3. In Actions, run **Apply organization settings** with **Apply changes** unchecked to preview. Set the repository Actions variable `IAC_AUTO_APPLY` to `true` when ready. The workflow then applies the baseline hourly. It can also be dispatched for one repo.

New repositories get the ruleset and the security configuration from GitHub as soon as they are created. The repository settings follow on the next sync.

## Run locally

Use Node.js 24+ and `gh` logged in as an organization owner. The token needs the `admin:org` scope: `gh auth refresh -h github.com -s admin:org`.

```sh
node github.ts plan                   # review all changes
node github.ts plan renovate-config   # review one repo's settings
node github.ts apply renovate-config  # pilot one repo's settings
node github.ts apply                  # reconcile the organization and all repos
```

Naming a repository reconciles only its `repositorySettings`; the organization ruleset and security configuration are skipped.

Avoid running a local `apply` while GitHub Actions is applying the baseline. If a write fails, run `plan` again to see what remains.
