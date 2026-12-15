# `@brillout/release-me`

Publish your npm packages.

[Features](#features)  
[Get started](#get-started)  
[Conventional Commits](#conventional-commits)  
[[GitHub Action] npm Release](#github-action-npm-release)\
[[GitHub Action] GitHub Release](#github-action-github-release)\
[[GitHub Action] Release Lint](#github-action-release-lint)\
[CLI](#cli)  

<br/>

## Features

- Monorepo support
- Can publish to npm via a GitHub Action instead of your machine: no npm login/2FA/token needed (see [[GitHub Action] npm Release](#github-action-npm-release))
- Creates: release Git commit & tag, `CHANGELOG.md`,  GitHub Release (see [[GitHub Action] GitHub Release](#github-action-github-release))
- Shows a preview of the release, and asks for confirmation before releasing
- "Commit releases": publish any commit as a pre-release, e.g. [`0.4.177-commit-ff3d6cd`](https://www.npmjs.com/package/vike/v/0.4.177-commit-ff3d6cd)
- Updates `const PROJECT_VERSION = '0.1.2'` of `PROJECT_VERSION.ts` files
- Only supports [`pnpm`](https://pnpm.io), with tight integration (it's a feature, not a bug)

<br/>

## Get started

1. Install:

   ```shell
   pnpm add -D @brillout/release-me
   ```

   > ℹ️  **Monorepo**
   >
   > Install it at your repository root.

2. Make sure your `package.json` defines a `build` script (`@brillout/release-me` runs it before releasing):

   ```diff
    // package.json
    {
      "name": "my-package",
      "version": "0.0.0",
      "scripts": {
   +    "build": "echo 'Build step before releasing'"
      }
    }
   ```

   > ℹ️  **Monorepo**
   >
   > Make sure it's defined for every package you want to release.

3. Add `release` scripts:

   ```diff
    // package.json
    {
      "name": "my-package",
      "version": "0.0.0",
      "scripts": {
        "build": "echo 'Build step before releasing'",
   +    "release": "release-me patch",
   +    "release:minor": "release-me minor",
   +    "release:major": "release-me major",
   +    "release:commit": "release-me commit"
      }
    }
   ```

   > ℹ️  **Monorepo**
   >
   > Add them to each package you want to release: a package is released by `@brillout/release-me` if and only if it defines a script that runs `release-me`.
   >
   > To release all packages at once, you can add such `release` scripts to the monorepo root's `package.json`:
   >
   > ```diff
   >  // package.json (monorepo root)
   >  {
   >    "scripts": {
   > +    "release": "pnpm --recursive --sequential run release --yes",
   > +    "release:minor": "pnpm --recursive --sequential run release:minor --yes",
   > +    "release:major": "pnpm --recursive --sequential run release:major --yes",
   > +    "release:commit": "pnpm --recursive --sequential run release:commit --yes",
   >    }
   >  }
   > ```

   > ℹ️  **Commit releases**
   >
   > Run `pnpm run release:commit` to publish the current commit to npm as a pre-release `my-package@1.2.3-commit-abc1234`.
   >
   > [With the GitHub Action](#github-action-npm-release), you can also use the **Run workflow** button on GitHub instead.
   >
   > ⚠️ **Only commit-release commits you trust** (e.g. review a pull request before commit-releasing it): a malicious commit can hijack the GitHub Action and push a malicious stable release.

4. Set up the GitHub Actions:

   ```shell
   pnpm exec release-me init
   ```

   > ℹ️  **Three GitHub Actions**
   >
   > The `init` command sets up:
   > - `.github/workflows/release-npm.yml` => for npm publishing, see [[GitHub Action] npm Release](#github-action-npm-release)
   > - `.github/workflows/release-github.yml` => for creating GitHub Releases, see [[GitHub Action] GitHub Release](#github-action-github-release)
   > - `.github/workflows/release-lint.yml` => ensures PR titles follow [Conventional Commits](#conventional-commits), see [[GitHub Action] Release Lint](#github-action-release-lint)

   > ℹ️  **Monorepo**
   >
   > `init` sets up `.github/workflows/release-lint.yml` only if your repository is a monorepo.

   > ℹ️  **Optional**
   >
   > You can skip the `init` command (no GitHub Action is set up and you publish to npm direclty from your machine), or you can set up only some using `init --npm`, `init --github`, or `init --lint`.

5. From now on, make sure to follow [Conventional Commits](#conventional-commits) for correct `CHANGELOG.md` generation.

That's it.

<br/>

## Conventional Commits

For proper `CHANGELOG.md` generation, you must follow [Conventional Commits](https://www.conventionalcommits.org).

[Basics](#basics)\
[Breaking changes](#breaking-changes)\
[Monorepo](#monorepo)

### Basics

`CHANGELOG.md` lists all commits prefixed with:

- `fix:` => improves existing functionality (e.g. bug fix)
- `feat:` => adds new functionality
- `perf:` => improves performance
- `revert:` => reverts a previous change

### Breaking changes

For breaking changes, append `BREAKING CHANGE:` to the commit message:

```
fix: make someFunction() take an argument object

BREAKING CHANGE: Replace `someFunction(someArg)` with `someFunction({ someArg })`.
```

Or add `!` before the colon: `fix!: make someFunction() take an argument object` (or `fix(my-package)!:`). `CHANGELOG.md` then lists its subject as the breaking change.

> [!NOTE]
> When introducing a breaking change, we recommend respecting [semver](https://semver.org) — don't `$ pnpm exec release-me patch` but `$ pnpm exec release-me major` instead (or `$ pnpm exec release-me minor` if your package's version is `0.y.z`).

### Monorepo

Each package has its own `CHANGELOG.md`, e.g. `packages/my-package/CHANGELOG.md` lists the commits with:

- A matching scope, e.g. `fix(my-package):` or `feat(my-package,some-other-package):`
- No scope (e.g. `fix:`), if it modifies a file inside `packages/my-package/`

> [!NOTE]
> You can use [[GitHub Action] Release Lint](#github-action-release-lint) to ensure PR titles use the right scope.

> [!NOTE]
> If the repository has only one package, `CHANGELOG.md` can live either at the repository root or inside the directory containing the package's `package.json` file. (You can move it: `@brillout/release-me` automatically finds it.)

<br/>

## [GitHub Action] npm Release

Instead of publishing to npm from your machine (which requires 2FA), you can let a GitHub Action publish to npm (without 2FA).

To set it up, run the following command which:
1. Creates `.github/workflows/release-npm.yml`
2. Sets up an npm <=> GitHub connection (via [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), without any npm secret token)

```shell
pnpm exec release-me init --npm
```

> [!WARNING]
> With the GitHub Action, anyone with write access can publish: **only give repository write access to people you trust**.

> [!NOTE]
> It's optional: if your repository doesn't have `.github/workflows/release-npm.yml` (or a custom workflow running `pnpm exec release-me workflow-release-npm`), then the release commands (e.g. `$ release-me patch`) publish directly to npm from your machine (requires 2FA).

### Custom workflow & platform binary packages

If your repository needs a custom release workflow (for example, `.github/workflows/release.yml` with an existing cross-compilation matrix for native binaries), add the publish and sync jobs below to your workflow instead of using `.github/workflows/release-npm.yml`. The snippet is a fragment for your existing build matrix: supply your own artifact download and staging step, and stage platform packages outside the wrapper package's `files` allowlist (or outside the package directory):

```yaml
on:
  push:
    branches: [main]
    tags: ['v[0-9]*', '**@[0-9]*']
  workflow_dispatch:
    inputs:
      commit_release__commit_ref:
        description: 'Commit ref to commit-release (leave empty to re-publish a tag)'
      commit_release__package_name:
        description: 'Package name to commit-release (default: all)'

jobs:
  build:
    if: github.ref_type == 'tag' || github.event_name == 'workflow_dispatch'
    # Your existing build matrix: check out `ref: ${{ inputs.commit_release__commit_ref }}`
    # and upload each platform binary as a workflow artifact.

  publish:
    if: github.ref_type == 'tag' || github.event_name == 'workflow_dispatch'
    needs: build
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ inputs.commit_release__commit_ref }}
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
      - uses: pnpm/action-setup@v6
      - run: pnpm install --ignore-scripts
      # Download build artifacts and stage each platform package outside the wrapper's `files` (or package dir):
      - uses: actions/download-artifact@v4
        with:
          path: ../artifacts
      - run: node scripts/stage-platform-packages.mjs --in ../artifacts --out ../npm-dist
      - run: pnpm exec release-me workflow-release-npm --extra-packages ../npm-dist/my-pkg-*
        env:
          RELEASE_TAG: ${{ github.ref_type == 'tag' && !inputs.commit_release__commit_ref && github.ref_name || '' }}
          COMMIT_RELEASE__PACKAGE_NAME: ${{ inputs.commit_release__package_name }}

  sync_github_releases:
    if: github.event_name == 'push' && github.ref_type == 'branch' && github.ref_name == 'main'
    concurrency:
      group: sync-github-releases
      cancel-in-progress: false
      queue: max
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v7
        with:
          ref: main
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
      - uses: pnpm/action-setup@v6
      - run: pnpm install --ignore-scripts
      - run: pnpm exec release-me generate-github-releases
        env:
          GITHUB_TOKEN: ${{ github.token }}
```

- `@brillout/release-me` automatically discovers a single custom `.github/workflows/*.{yml,yaml}` file that runs `pnpm exec release-me workflow-release-npm` and/or `pnpm exec release-me generate-github-releases`, and `init` leaves it untouched.
- `--extra-packages <dirs...>` publishes staged companion packages (such as platform binary packages) before the main package(s), keeping exact-version platform `optionalDependencies` in sync on stable releases when every `workflow-release-npm` step in your custom workflow uses `--extra-packages`, validating their versions before publishing, and bumping matching extras and pins on commit releases.
- `$ pnpm exec release-me npm-connection` (and `init`) offer to connect exact-version platform `optionalDependencies` packages already on npm when their version matches the wrapper's version and your custom workflow uses `--extra-packages` (respecting its concrete job `environment:`, if any).

<br/>

## [GitHub Action] GitHub Release

You can let a GitHub Action automatically generate GitHub Releases from your `CHANGELOG.md` files.

To set it up, run the following command which will create a `.github/workflows/release-github.yml` file.

```shell
pnpm exec release-me init --github
```

> [!NOTE]
> **It's a full sync**: GitHub Releases are created, updated, and deleted to match `CHANGELOG.md` exactly (overwriting any manual edits).
>
> `CHANGELOG.md` is the source of truth, so always edit it instead of GitHub Releases.

> [!NOTE]
> It's automatically run whenever a `CHANGELOG.md` change is pushed to `main`.

> [!NOTE]
> It's optional: omit/remove the GitHub Action to opt out of this feature.

For the first sync, you can manually trigger it by running:

```shell
pnpm exec release-me generate-github-releases
```

> [!NOTE]
> The first sync can create A LOT of GitHub Releases: one for every version listed in `CHANGELOG.md`.

<details>
<summary>Debug commands</summary>

Preview the changes without making them:

```shell
pnpm exec release-me generate-github-releases --dry-run
```

Generate GitHub Releases only for some packages (by name or directory):

```shell
pnpm exec release-me generate-github-releases some-package packages/another-package
```

Delete all GitHub Releases of the repository (`CHANGELOG.md` and Git tags are kept, so that `generate-github-releases` can re-create them):

```shell
pnpm exec release-me delete-all-github-releases
```

Run locally, these commands use the environment variable `GITHUB_TOKEN`, or else the token of the GitHub CLI `gh` (`$ gh auth login`). Without `--dry-run`, the token needs write access to the repository's contents.

</details>

<br/>

## [GitHub Action] Release Lint

You can let a GitHub Action check the title of PRs, for a correct squash-merge commit message that follows [Conventional Commits](#conventional-commits).

To set it up, run the following command which will create a `.github/workflows/release-lint.yml` file.

```shell
pnpm exec release-me init --lint
```

The GitHub Action fails when:
- `fix(some-package):` (or `feat(some-package):`, ...) doesn't match the PR's changes
- `fix:` (or `feat:`, ...) while the PR affects multiple packages

The same goes for breaking changes marked with `!`, e.g. `feat(some-package)!:`, whatever their type: `CHANGELOG.md` lists them all, even `chore!:`.

> [!NOTE]
> It's only meant for [monorepos](#monorepo).

> [!NOTE]
> It's run whenever a PR is opened, pushed to, or edited (e.g. its title): fixing the title makes the check pass.

> [!NOTE]
> It's optional: omit/remove the GitHub Action to opt out of this feature.

<br/>

## CLI

### Release

```shell
pnpm exec release-me patch        # Release a new patch version (0.1.2 => 0.1.3)
pnpm exec release-me minor        # Release a new minor version (0.1.2 => 0.2.0)
pnpm exec release-me major        # Release a new major version (0.1.2 => 1.0.0)
pnpm exec release-me v0.1.2       # Release a specific version
pnpm exec release-me commit       # Release the current commit (0.1.2-commit-abcd123)
pnpm exec release-me ... --yes    # Skip confirmation
pnpm exec release-me ... --force  # Release in unexpected situations
```

### Other

```shell
pnpm exec release-me npm-connection # Show and/or fix the npm <=> GitHub connection
pnpm exec release-me npm-connection --manual # Show how to fix it yourself on npmjs.com
pnpm exec release-me generate-github-releases # Generate GitHub Reeases from CHANGELOG.md
pnpm exec release-me delete-all-github-releases # Delete all GitHub Releases
```
