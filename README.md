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

   > ℹ️  **Optional**
   >
   > You can skip the `init` command (no GitHub Action is set up and you publish to npm direclty from your machine), or you can set up only some using `init --npm`, `init --github`, or `init --lint`.

5. From now on, make sure to follow [Conventional Commits](#conventional-commits) for correct `CHANGELOG.md` generation.

That's it.

<br/>

## Conventional Commits

Follow Conventional Commits ([conventionalcommits.org](https://www.conventionalcommits.org)), so that `@brillout/release-me` can generate `CHANGELOG.md` using your commit messages:

- `fix:` => bug fix or some polishing (e.g. improved error message).
- `feat:` => new feature, i.e. new functionality.

For breaking changes, append `BREAKING CHANGE:` to the commit message:

```
fix: make someFunction() take an argument object

BREAKING CHANGE: Replace `someFunction(someArg)` with `someFunction({ someArg })`.
```

> [!NOTE]
> When introducing a breaking change, in order to respect the [semver](https://semver.org) convention, don't `$ pnpm exec release-me patch` but `$ pnpm exec release-me major` instead (or `$ pnpm exec release-me minor` if your package's version is `0.y.z`).

> [!NOTE]
> If the repository has only one package, `CHANGELOG.md` can live either at the repository root or inside the directory containing the package's `package.json` file. (You can move it: `@brillout/release-me` automatically finds it.)

### Monorepo

Each package has its own `CHANGELOG.md` (`packages/my-package/CHANGELOG.md`), with the following commits:

- If the commit has a scope (e.g. `fix(some-package): some commit`), it is included only if the scope matches the package's `package.json#name`.
- If the commit has no scope (e.g. `fix: some commit`), it is included only if it modifies a file within the package's root directory (i.e. the directory where the package's `package.json` lives).

> [!NOTE]
> A commit without scope that modifies several packages is included in the `CHANGELOG.md` of each package, which is usually unwanted: add the scope of the package the change is about. The [[GitHub Action] Release Lint](#github-action-release-lint) makes CI fail on pull requests that miss it.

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
> It's optional: if your repository doesn't have the `.github/workflows/release-npm.yml` file, then the release commands (e.g. `$ release-me patch`) publish directly to npm from your machine (requires 2FA).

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

You can let a GitHub Action check the title of pull requests: when merging a pull request with **Squash and merge**, its title is the commit message that `@brillout/release-me` uses for `CHANGELOG.md`.

It's only for monorepos (repositories with several packages): `init` sets it up only if your repository has several packages.

To set it up, run the following command which will create a `.github/workflows/release-lint.yml` file.

```shell
pnpm exec release-me init --lint
```

The check fails if the title adds an entry to `CHANGELOG.md` (e.g. `fix:` and `feat:`, see [Conventional Commits](#conventional-commits)) and:
- The pull request modifies several packages, while the title has no scope (e.g. `fix: some fix`): it would add an entry to the `CHANGELOG.md` of each package. Add the scope of the package the change is about (e.g. `fix(some-package): some fix`).
- The title's scope isn't the name of a package (e.g. a typo `fix(some-pakage): some fix`): it wouldn't add an entry to any `CHANGELOG.md`.
- The title's scope is a package that the pull request doesn't modify, while it modifies other packages: the scope should match the pull request's changes.

> [!NOTE]
> It's run whenever a pull request is opened, pushed to, or edited (e.g. its title): fixing the title makes the check pass.

> [!NOTE]
> It only checks the title, which is the commit message only with **Squash and merge**. For a pull request with a single commit, GitHub uses the commit's message instead, unless the repository's setting **Default commit message** (of **Allow squash merging**) is **Pull request title**.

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
pnpm exec release-me generate-github-releases # Generate GitHub Reeases from CHANGELOG.md
pnpm exec release-me delete-all-github-releases # Delete all GitHub Releases
```
