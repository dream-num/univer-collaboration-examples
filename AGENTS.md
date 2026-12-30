# Branch policy

- `main` is the only long-lived branch. It depends only on publicly released stable SDK packages
  (`X.Y.Z`), never carries an `.npmrc`, and can always be installed from the public npm registry.
- A change that works against the published stable SDK is made on a short-lived branch from `main`
  and opens a pull request against `main` (new examples, fixes, documentation, or stable SDK
  upgrades).
- `next` is an ephemeral branch that exists only during an active public prerelease cycle
  (`alpha`, `beta`, `rc`). It is created automatically from `main` by `.github/workflows/sync-public-release.yml`
  on the first public prerelease, receives subsequent public prerelease sync PRs, and is deleted
  automatically once the corresponding stable release merges into `main`. Do not create permanent
  `dev` or `<version>-next` branches.
- Pre-promotion verification runs (`registry_mode: insider`) verify candidate packages in an
  unmerged verification PR without creating `next` (targeting `main` when `next` does not exist or
  for stable candidates, and `next` while an active prerelease cycle is underway).
- If a change requires a prerelease public SDK while `next` is active, start a short-lived feature
  branch from `next` and open a pull request against `next`.
- The CI `merge-gate` check runs on pull requests targeting `main` and on `main` itself. It fails
  while a committed `.npmrc` points at a non-public registry or any `@univerjs` / `@univerjs-pro`
  dependency has a pre-release version, so prerelease dependencies cannot land on `main`. Pull
  requests targeting `next` run `quality` only.
- Feature branches are short-lived, start from the branch they target, and are deleted after merging.
- Each example's `package.json` pins exact SDK versions. Automated and manual upgrade details are
  documented in `docs/upgrading-the-univer-sdk.md`.
