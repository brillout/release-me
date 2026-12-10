import { describe, expect, it } from 'vitest'
import pc from '@brillout/picocolors'
import { checkPrTitle } from './prTitle.ts'

const monorepo = [
  { packageName: 'vike', packageRootDirRelative: 'packages/vike' },
  { packageName: 'vike-react', packageRootDirRelative: 'packages/vike-react' },
]
const singlePackage = [{ packageName: 'my-package', packageRootDirRelative: '.' }]

function check(title: string, packages: typeof monorepo, changedFiles: string[]) {
  const { ok, message } = checkPrTitle(title, packages, changedFiles)
  return { ok, message: pc.rm(message) }
}

describe('checkPrTitle()', () => {
  it('fails a title without scope that modifies several packages', () => {
    const { ok, message } = check('fix: some fix', monorepo, ['packages/vike/a.ts', 'packages/vike-react/b.ts'])
    expect(ok).toBe(false)
    expect(message).toContain('several packages (vike, vike-react)')
    expect(message).toContain('e.g. "fix(vike): some fix"')
  })
  it('passes a title without scope that modifies one package', () => {
    const { ok, message } = check('feat: some feature', monorepo, ['packages/vike-react/b.ts', 'README.md'])
    expect(ok).toBe(true)
    expect(message).toContain('CHANGELOG.md of vike-react')
  })
  it('passes a title without scope that modifies no package', () => {
    expect(check('fix: some fix', monorepo, ['.github/workflows/ci.yml']).ok).toBe(true)
  })
  it("doesn't confuse a package with another package whose directory starts the same", () => {
    expect(check('fix: some fix', monorepo, ['packages/vike-react/b.ts']).message).toContain(
      'CHANGELOG.md of vike-react',
    )
  })
  it('passes a title whose scope is a package', () => {
    const { ok, message } = check('fix(vike): some fix', monorepo, ['packages/vike/a.ts', 'packages/vike-react/b.ts'])
    expect(ok).toBe(true)
    expect(message).toContain('CHANGELOG.md of vike')
  })
  it("fails a title whose scope isn't a package", () => {
    const { ok, message } = check('fix(vike-reac): some fix', monorepo, ['packages/vike-react/b.ts'])
    expect(ok).toBe(false)
    expect(message).toContain(
      'The scope vike-reac of the title "fix(vike-reac): some fix" isn\'t the name of a package (vike, vike-react)',
    )
  })
  it("fails a title whose scope is a package that the pull request doesn't modify", () => {
    const { ok, message } = check('fix(vike): some fix', monorepo, ['packages/vike-react/b.ts'])
    expect(ok).toBe(false)
    expect(message).toContain("but the pull request doesn't modify vike (it modifies vike-react)")
    expect(message).toContain('e.g. "fix(vike-react): some fix"')
  })
  it('passes any package as scope if the pull request modifies no package', () => {
    expect(check('fix(vike): update dependency', monorepo, ['pnpm-lock.yaml']).ok).toBe(true)
  })
  it("passes a title that doesn't add a CHANGELOG.md entry", () => {
    const changedFiles = ['packages/vike/a.ts', 'packages/vike-react/b.ts']
    for (const title of ['chore: update deps', 'docs(website): some docs', 'refactor: some refactor', 'improve']) {
      const { ok, message } = check(title, monorepo, changedFiles)
      expect(ok).toBe(true)
      expect(message).toContain("doesn't add a CHANGELOG.md entry")
    }
  })
  it('checks the types that add a CHANGELOG.md entry', () => {
    const changedFiles = ['packages/vike/a.ts', 'packages/vike-react/b.ts']
    for (const title of ['feat: x', 'fix: x', 'perf: x', 'revert: x']) {
      expect(check(title, monorepo, changedFiles).ok).toBe(false)
    }
  })
  it('single package: passes a title without scope, whatever files it modifies', () => {
    const { ok, message } = check('fix: some fix', singlePackage, ['src/a.ts'])
    expect(ok).toBe(true)
    expect(message).toContain('CHANGELOG.md of my-package')
    const nested = [{ packageName: 'my-package', packageRootDirRelative: 'packages/my-package' }]
    expect(check('fix: some fix', nested, ['README.md']).message).toContain('CHANGELOG.md of my-package')
  })
  it("single package: fails a title whose scope isn't the package", () => {
    expect(check('fix(cli): some fix', singlePackage, ['src/a.ts']).ok).toBe(false)
  })
})
