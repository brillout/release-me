export { checkPrTitle }
export type { PrTitleCheck }

// Whether the title of a pull request, used as the commit message of its squash merge, adds the right CHANGELOG.md
// entries. It mirrors which commits a package's CHANGELOG.md includes (see writeChangeLog() in ../../releaseMe.ts):
// - A commit with a scope (e.g. `fix(some-package): some commit`): only the CHANGELOG.md of the package named by the scope.
// - A commit without scope (e.g. `fix: some commit`), with several packages: the CHANGELOG.md of each package whose root
//   directory it modifies, which is error prone when it modifies several (see https://github.com/brillout/release-me/issues/50).
// The title fails the check if:
// - It has no scope while the pull request modifies several packages: it adds an entry to several CHANGELOG.md files.
// - Its scope isn't the name of a package (e.g. a typo): no CHANGELOG.md includes it.
// - Its scope is a package that the pull request doesn't modify, while it modifies other packages.

import pc from '@brillout/picocolors'

type Package = { packageName: string; packageRootDirRelative: string }
type PrTitleCheck = { ok: boolean; message: string }

// The commit message header of the `angular` preset (see node_modules/conventional-changelog-angular/src/parser.js)
const headerPattern = /^(\w*)(?:\((.*)\))?: (.*)$/
// The commit types that the `angular` preset adds to CHANGELOG.md (see node_modules/conventional-changelog-angular/src/writer.js)
const changelogTypes = ['feat', 'fix', 'perf', 'revert']

function checkPrTitle(
  title: string,
  /** The packages that release-me releases (see getReleaseMePackages()) */
  packages: Package[],
  /** The files the pull request modifies, relative to the repository root */
  changedFiles: string[],
): PrTitleCheck {
  // Quoted: the GitHub Action shows the message as an annotation, without colors
  const titleLabel = pc.bold(`"${title}"`)
  const match = headerPattern.exec(title.trim())
  const [, type, scope, subject] = match ?? []
  if (!type || !changelogTypes.includes(type)) {
    return { ok: true, message: `The title ${titleLabel} doesn't add a CHANGELOG.md entry.` }
  }
  const packageNames = packages.map(({ packageName }) => packageName)
  // With a single package, its CHANGELOG.md includes the commits without scope, whatever files they modify
  const packagesModified =
    packageNames.length === 1
      ? packageNames
      : packages
          .filter(({ packageRootDirRelative }) =>
            changedFiles.some((filePath) => isInside(filePath, packageRootDirRelative)),
          )
          .map(({ packageName }) => packageName)
  const fixScope = (packageName: string) =>
    `Change the scope to the name of the package the change is about, e.g. ${pc.bold(
      `"${type}(${packageName}): ${subject}"`,
    )}.`

  if (scope) {
    if (!packageNames.includes(scope)) {
      return {
        ok: false,
        message: `The scope ${pc.cyan(scope)} of the title ${titleLabel} isn't the name of a package (${formatList(
          packageNames,
        )}): it doesn't add an entry to any CHANGELOG.md. ${fixScope(packagesModified[0] ?? packageNames[0]!)}`,
      }
    }
    // The scope must match the changes of the pull request. A pull request that modifies no package (e.g. it only
    // updates pnpm-lock.yaml) can have any package as scope.
    if (packagesModified.length > 0 && !packagesModified.includes(scope)) {
      return {
        ok: false,
        message: `The title ${titleLabel} adds an entry to the CHANGELOG.md of ${pc.cyan(
          scope,
        )}, but the pull request doesn't modify ${pc.cyan(scope)} (it modifies ${formatList(
          packagesModified,
        )}). ${fixScope(packagesModified[0]!)}`,
      }
    }
    return { ok: true, message: `The title ${titleLabel} adds an entry to the CHANGELOG.md of ${pc.cyan(scope)}.` }
  }

  if (packagesModified.length > 1) {
    return {
      ok: false,
      message: `The pull request modifies several packages (${formatList(
        packagesModified,
      )}), so the title ${titleLabel} adds an entry to the CHANGELOG.md of each. Add the name of the package the change is about as the title's scope, e.g. ${pc.bold(
        `"${type}(${packagesModified[0]}): ${subject}"`,
      )}.`,
    }
  }
  if (packagesModified.length === 1) {
    return {
      ok: true,
      message: `The title ${titleLabel} adds an entry to the CHANGELOG.md of ${pc.cyan(packagesModified[0]!)}.`,
    }
  }
  return {
    ok: true,
    message: `The title ${titleLabel} doesn't add a CHANGELOG.md entry: the pull request doesn't modify any package.`,
  }
}

/** Whether the file is within the directory (`.` is the repository root), as `$ git log -- <dir>` matches it */
function isInside(filePath: string, dir: string): boolean {
  return dir === '.' || filePath.startsWith(`${dir}/`)
}

function formatList(names: string[]): string {
  return names.map((name) => pc.cyan(name)).join(', ')
}
