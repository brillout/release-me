export { getScopePackageNames }

/**
 * The packages that the scope of a commit names: `fix(some-package): some commit` is about one package, and a change
 * about several packages lists them, separated by commas: `fix(some-package,other-package): some commit`.
 *
 * `some-package, other-package` => `['some-package', 'other-package']`
 */
function getScopePackageNames(scope: string): string[] {
  const names = scope
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  return [...new Set(names)]
}
