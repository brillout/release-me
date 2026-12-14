export { checkPrTitle }
export type { PrTitleCheck }

// Whether the title of a PR, used as the commit message of its squash merge, adds the right CHANGELOG.md
// entries. It mirrors which commits a package's CHANGELOG.md includes (see writeChangeLog() in ../../releaseMe.ts):
// - A commit with a scope (e.g. `fix(some-package): some commit`): only the CHANGELOG.md of the package named by the scope.
//   A change about several packages lists them, separated by commas (e.g. `fix(some-package,other-package): some commit`):
//   the CHANGELOG.md of each.
// - A commit without scope (e.g. `fix: some commit`), with several packages: the CHANGELOG.md of each package whose root
//   directory it modifies, which is error prone when it modifies several (see https://github.com/brillout/release-me/issues/50).
// - A `!` marks a breaking change (e.g. `feat!: some feature`, `fix(some-package)!: some fix`): the same CHANGELOG.md
//   files as without it (see ../../utils/commitHeader.ts).
// The title fails the check if:
// - It has no scope while the PR modifies several packages: it adds an entry to several CHANGELOG.md files.
// - Its scope names something that isn't a package (e.g. a typo): no CHANGELOG.md includes it.
// - Its scope names a package that the PR doesn't modify, while it modifies other packages.

import pc from '@brillout/picocolors'
import { getScopePackageNames } from '../../utils/commitScope.ts'
import { breakingHeaderPattern, headerPattern } from '../../utils/commitHeader.ts'

type Package = { packageName: string; packageRootDirRelative: string }
type PrTitleCheck = { ok: boolean; message: string }

// The commit types that the `angular` preset adds to CHANGELOG.md (see node_modules/conventional-changelog-angular/src/writer.js).
// It adds a breaking change whatever its type, e.g. `chore!: drop Node 18`.
const changelogTypes = ['feat', 'fix', 'perf', 'revert']

function checkPrTitle(
  title: string,
  /** The packages that release-me releases (see getReleaseMePackages()) */
  packages: Package[],
  /** The files the PR modifies, relative to the repository root */
  changedFiles: string[],
): PrTitleCheck {
  // Quoted: the GitHub Action shows the message as an annotation, without colors
  const titleLabel = pc.bold(`"${title}"`)
  const header = title.trim()
  const match = headerPattern.exec(header)
  const [, type, scope, subject] = match ?? []
  const isBreaking = breakingHeaderPattern.test(header)
  if (!match || (!changelogTypes.includes(type!) && !isBreaking)) {
    return { ok: true, message: `The title ${titleLabel} doesn't add a CHANGELOG.md entry.` }
  }
  const packageNames = packages.map(({ packageName }) => packageName)
  // With a single package, its CHANGELOG.md includes the commits without scope, whatever files they modify.
  // With several, the packages the PR modifies, the one it modifies the most files of first: the PR is most likely
  // about it, so the messages below suggest it.
  const packagesModified =
    packageNames.length === 1
      ? packageNames
      : packages
          .map(({ packageName, packageRootDirRelative }) => ({
            packageName,
            filesModified: changedFiles.filter((filePath) => isInside(filePath, packageRootDirRelative)).length,
          }))
          .filter(({ filesModified }) => filesModified > 0)
          .sort((a, b) => b.filesModified - a.filesModified)
          .map(({ packageName }) => packageName)
  // The title with the given packages as scope, keeping the `!` of a breaking change
  const titleWithScope = (scopePackageNames: string[]) =>
    pc.bold(`"${type}(${scopePackageNames.join(',')})${isBreaking ? '!' : ''}: ${subject}"`)
  const fixScope = (scopePackageNames: string[]) =>
    `Change the scope to the name of the package the change is about, or to the names of the packages separated by commas, e.g. ${titleWithScope(
      scopePackageNames,
    )}.`

  if (scope) {
    const scopePackageNames = getScopePackageNames(scope)
    const scopePackages = scopePackageNames.filter((name) => packageNames.includes(name))
    const notPackages = scopePackageNames.filter((name) => !packageNames.includes(name))
    const fixScopePackages = scopePackages.length > 0 ? scopePackages : [packagesModified[0] ?? packageNames[0]!]
    // A single name (or none, e.g. `fix(,): some fix`) that isn't a package
    if (scopePackageNames.length <= 1 && scopePackages.length === 0) {
      return {
        ok: false,
        message: `The scope ${pc.cyan(scope)} of the title ${titleLabel} isn't the name of a package (${formatList(
          packageNames,
        )}): it doesn't add an entry to any CHANGELOG.md. ${fixScope(fixScopePackages)}`,
      }
    }
    if (notPackages.length > 0) {
      return {
        ok: false,
        message: `The scope ${pc.cyan(scope)} of the title ${titleLabel} names ${formatList(notPackages)}, which ${
          notPackages.length > 1 ? "aren't packages" : "isn't a package"
        } (${formatList(packageNames)}). ${fixScope(fixScopePackages)}`,
      }
    }
    // The scope must match the changes of the PR. A PR that modifies no package (e.g. it only
    // updates pnpm-lock.yaml) can have any package as scope.
    const notModified = scopePackageNames.filter((name) => !packagesModified.includes(name))
    if (packagesModified.length > 0 && notModified.length > 0) {
      const scopeModified = scopePackageNames.filter((name) => packagesModified.includes(name))
      return {
        ok: false,
        message: `The title ${titleLabel} adds an entry to the CHANGELOG.md of ${formatList(
          notModified,
        )}, but the PR doesn't modify ${formatList(notModified)} (it modifies ${formatList(
          packagesModified,
        )}). ${fixScope(scopeModified.length > 0 ? scopeModified : [packagesModified[0]!])}`,
      }
    }
    return {
      ok: true,
      message: `The title ${titleLabel} adds an entry to the CHANGELOG.md of ${formatList(scopePackageNames)}.`,
    }
  }

  if (packagesModified.length > 1) {
    const mostModified = packagesModified[0]!
    return {
      ok: false,
      // One title per line, to copy it
      message: [
        `The PR modifies several packages (${formatList(
          packagesModified,
        )}), so the title ${titleLabel} needs a scope naming the packages the change is about (for proper CHANGELOG.md generation).`,
        'For example:',
        `- ${titleWithScope([mostModified])} if the change is only about ${pc.cyan(mostModified)}`,
        `- ${titleWithScope(packagesModified)} if the change is about each of them`,
      ].join('\n'),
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
    message: `The title ${titleLabel} doesn't add a CHANGELOG.md entry: the PR doesn't modify any package.`,
  }
}

/** Whether the file is within the directory (`.` is the repository root), as `$ git log -- <dir>` matches it */
function isInside(filePath: string, dir: string): boolean {
  return dir === '.' || filePath.startsWith(`${dir}/`)
}

function formatList(names: string[]): string {
  return names.map((name) => pc.cyan(name)).join(', ')
}
