import { describe, expect, it } from 'vitest'
import pc from '@brillout/picocolors'
import { checkPrTitle } from './checkPrTitle.ts'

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
    expect(message).toBe(
      [
        'The PR modifies several packages (vike, vike-react), so the title "fix: some fix" needs a scope naming the packages the change is about (for proper CHANGELOG.md generation).',
        'For example:',
        '- "fix(vike): some fix" if the change is only about vike',
        '- "fix(vike,vike-react): some fix" if the change is about each of them',
      ].join('\n'),
    )
  })
  it('suggests first the package that a title without scope modifies the most files of', () => {
    const changedFiles = ['packages/vike/a.ts', 'packages/vike-react/b.ts', 'packages/vike-react/c.ts']
    const { message } = check('fix: some fix', monorepo, changedFiles)
    expect(message).toContain('several packages (vike-react, vike)')
    expect(message).toContain('- "fix(vike-react): some fix" if the change is only about vike-react')
    expect(message).toContain('- "fix(vike-react,vike): some fix" if the change is about each of them')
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
  it("fails a title whose scope is a package that the PR doesn't modify", () => {
    const { ok, message } = check('fix(vike): some fix', monorepo, ['packages/vike-react/b.ts'])
    expect(ok).toBe(false)
    expect(message).toContain("but the PR doesn't modify vike (it modifies vike-react)")
    expect(message).toContain('e.g. "fix(vike-react): some fix"')
  })
  it('passes a title whose scope lists packages that the PR modifies', () => {
    const changedFiles = ['packages/vike/a.ts', 'packages/vike-react/b.ts']
    for (const title of ['fix(vike,vike-react): some fix', 'fix(vike, vike-react): some fix']) {
      const { ok, message } = check(title, monorepo, changedFiles)
      expect(ok).toBe(true)
      expect(message).toContain('CHANGELOG.md of vike, vike-react.')
    }
  })
  it("fails a title whose scope lists a name that isn't a package", () => {
    const changedFiles = ['packages/vike/a.ts', 'packages/vike-react/b.ts']
    const { ok, message } = check('fix(vike,vike-reac): some fix', monorepo, changedFiles)
    expect(ok).toBe(false)
    expect(message).toContain(
      'The scope vike,vike-reac of the title "fix(vike,vike-reac): some fix" names vike-reac, which isn\'t a package (vike, vike-react)',
    )
    expect(message).toContain('e.g. "fix(vike): some fix"')
    expect(check('fix(vik,vike-reac): some fix', monorepo, changedFiles).message).toContain(
      "names vik, vike-reac, which aren't packages",
    )
  })
  it('fails a title whose scope is empty', () => {
    const { ok, message } = check('fix(,): some fix', monorepo, ['packages/vike/a.ts'])
    expect(ok).toBe(false)
    expect(message).toContain("isn't the name of a package")
    expect(message).toContain('e.g. "fix(vike): some fix"')
  })
  it("fails a title whose scope lists a package that the PR doesn't modify", () => {
    const { ok, message } = check('fix(vike,vike-react): some fix', monorepo, ['packages/vike-react/b.ts'])
    expect(ok).toBe(false)
    expect(message).toContain("adds an entry to the CHANGELOG.md of vike, but the PR doesn't modify vike")
    expect(message).toContain('e.g. "fix(vike-react): some fix"')
  })
  it('passes any package as scope if the PR modifies no package', () => {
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
  it('checks a title with the `!` of a breaking change', () => {
    const changedFiles = ['packages/vike/a.ts', 'packages/vike-react/b.ts']
    const { ok, message } = check('feat!: some feature', monorepo, changedFiles)
    expect(ok).toBe(false)
    expect(message).toContain('several packages (vike, vike-react)')
    expect(message).toContain('- "feat(vike)!: some feature" if the change is only about vike')
    expect(message).toContain('- "feat(vike,vike-react)!: some feature" if the change is about each of them')
    const scoped = check('feat(vike,vike-react)!: some feature', monorepo, changedFiles)
    expect(scoped.ok).toBe(true)
    expect(scoped.message).toContain('CHANGELOG.md of vike, vike-react.')
    expect(check('fix(vike)!: some fix', monorepo, ['packages/vike-react/b.ts']).message).toContain(
      'e.g. "fix(vike-react)!: some fix"',
    )
    // CHANGELOG.md includes a breaking change whatever its type
    expect(check('chore!: drop Node 18', monorepo, changedFiles).message).toContain('- "chore(vike)!: drop Node 18"')
    expect(check('chore: update deps', monorepo, changedFiles).ok).toBe(true)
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
