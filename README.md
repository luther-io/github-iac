# luther-io GitHub settings

`github.ts` reconciles repository settings for [luther-io](https://github.com/luther-io). It discovers existing and newly created repositories on each run and compares their settings directly with GitHub. There are no state files.

## Baseline

- Enable Dependabot alerts. Disable Dependabot security update PRs to match the [shared Renovate policy](https://github.com/luther-io/renovate-config). Repositories without Renovate get alerts only. The plan reports existing `.github/dependabot.yml` files; remove them in the source repository if migrating version-update PRs to Renovate.
- Delete head branches after PR merges.
- On the default branch, require signed commits and a pull request with zero approval requirements. Block force-pushes and branch deletion. Existing rulesets and classic branch protections stay in place and can be stricter.

GitHub Free only supports branch rulesets on public repositories. Forks skip per-repository branch rulesets to allow upstream syncing. Empty repositories without an inherited ruleset get branch protection on the next run after their first commit. Archived and disabled repositories are skipped.

## Automatic sync on GitHub Free or Team

1. Put this directory in a private repository in `luther-io` with the [sync workflow](.github/workflows/reconcile.yml) on its default branch.
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) owned by `luther-io` with **All repositories** access and repository permissions **Administration: Read and write** and **Contents: Read-only**. Add it as the `IAC_REPO_TOKEN` Actions secret in the private IaC repository.
3. In Actions, run **Reconcile repository settings** with **Apply changes** unchecked to preview. Set the repository Actions variable `IAC_AUTO_APPLY` to `true` when ready. The workflow then applies the baseline hourly, including to newly created or transferred repositories. It can also be dispatched for one repo.

On Free, new public repos get branch protection on the next successful sync after the first commit. Private repos still get the other settings.

## Native defaults for new repositories

**Branch protection on Team:** Run `node github.ts org-ruleset > org-ruleset.json` and import it once under **Organization Settings → Repository → Rulesets**. The file targets the default branch in all repositories, with current forks excluded by name. Add later forks to the exclusions if they need to sync upstream. GitHub automatically applies the active ruleset to new public and private repos. The sync detects the inherited ruleset and skips managing a duplicate. Previously created repo-level rulesets still apply until removed.

**Dependabot on any plan:** In [organization security configurations](https://github.com/organizations/luther-io/settings/security/configurations), make a configuration the default for all new repos with dependency graph and Dependabot alerts enabled and Dependabot security updates disabled. This covers repositories at creation; the sync still handles transferred repositories and merged-branch cleanup.

## Run locally

Use Node.js 24+ and `gh` logged in as an administrator of the repositories.

```sh
node github.ts plan                   # review all changes
node github.ts plan renovate-config   # review a single repo
node github.ts apply renovate-config  # pilot one repo
node github.ts apply                  # reconcile all repos
```

Avoid running a local `apply` while GitHub Actions is applying the baseline. If a write fails, run `plan` again to see what remains.
