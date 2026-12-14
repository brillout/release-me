import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  getGitHubReleaseWorkflow,
  getNpmReleaseWorkflow,
  getWorkflowFilesToInit,
  publishesViaGitHubAction,
  type WorkflowFileOptions,
} from './workflowFiles.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})
function createRepo(workflowFiles: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-me-'))
  dirs.push(dir)
  for (const [fileName, content] of Object.entries(workflowFiles)) {
    fs.mkdirSync(path.join(dir, '.github/workflows'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.github/workflows', fileName), content)
  }
  return dir
}
function getFileNames(dir: string, options: WorkflowFileOptions, hasMultiplePackages: boolean) {
  const { workflowFilesToInit, skipped } = getWorkflowFilesToInit(dir, options, hasMultiplePackages)
  return {
    toInit: workflowFilesToInit.map(({ fileName }) => fileName),
    skipped: skipped.map(({ fileName }) => fileName),
  }
}

describe('getWorkflowFilesToInit()', () => {
  it('sets up release-lint.yml only in a monorepo', () => {
    expect(getFileNames(createRepo(), {}, true)).toEqual({
      toInit: ['release-npm.yml', 'release-github.yml', 'release-lint.yml'],
      skipped: [],
    })
    expect(getFileNames(createRepo(), {}, false)).toEqual({
      toInit: ['release-npm.yml', 'release-github.yml'],
      skipped: [],
    })
  })
  it('skips --lint with a single package', () => {
    expect(getFileNames(createRepo(), { lint: true }, true)).toEqual({ toInit: ['release-lint.yml'], skipped: [] })
    expect(getFileNames(createRepo(), { lint: true, npm: true }, false)).toEqual({
      toInit: ['release-npm.yml'],
      skipped: ['release-lint.yml'],
    })
  })
  it('updates release-lint.yml if it is already set up, also with a single package', () => {
    const dir = createRepo({ 'release-lint.yml': 'run: pnpm exec release-me workflow-release-lint\n' })
    expect(getFileNames(dir, {}, false)).toEqual({ toInit: ['release-lint.yml'], skipped: [] })
    expect(getFileNames(dir, { lint: true }, false)).toEqual({ toInit: ['release-lint.yml'], skipped: [] })
  })
  it('skips release-npm.yml when a custom npm release workflow exists unless --npm is passed', () => {
    const dir = createRepo({ 'release.yml': 'run: pnpm exec release-me workflow-release-npm\n' })
    expect(getFileNames(dir, {}, false)).toEqual({ toInit: ['release-github.yml'], skipped: [] })
    expect(getFileNames(dir, {}, true)).toEqual({
      toInit: ['release-github.yml', 'release-lint.yml'],
      skipped: [],
    })
    expect(getFileNames(dir, { npm: true }, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
  })
  it('skips both release-npm.yml and release-github.yml when a single custom release.yml runs both commands', () => {
    const dir = createRepo({
      'release.yml':
        'run: pnpm exec release-me workflow-release-npm\nrun: pnpm exec release-me generate-github-releases\n',
    })
    expect(getFileNames(dir, {}, false)).toEqual({ toInit: [], skipped: [] })
    expect(getFileNames(dir, {}, true)).toEqual({ toInit: ['release-lint.yml'], skipped: [] })
    expect(getGitHubReleaseWorkflow(dir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
  })
})

describe('getNpmReleaseWorkflow() & publishesViaGitHubAction()', () => {
  it('returns null when no workflow runs workflow-release-npm', () => {
    const emptyDir = createRepo()
    expect(getNpmReleaseWorkflow(emptyDir)).toBe(null)
    expect(publishesViaGitHubAction(emptyDir)).toBe(false)

    const unrelatedDir = createRepo({
      'ci.yml': 'run: pnpm test\n',
      'release-npm.yml': 'run: echo unrelated\n',
    })
    expect(getNpmReleaseWorkflow(unrelatedDir)).toBe(null)
    expect(publishesViaGitHubAction(unrelatedDir)).toBe(false)
  })
  it('prefers managed release-npm.yml when present', () => {
    const dir = createRepo({
      'release-npm.yml': 'run: pnpm exec release-me workflow-release-npm\n',
      'release.yml': 'run: pnpm exec release-me workflow-release-npm\n',
    })
    expect(getNpmReleaseWorkflow(dir)).toEqual({
      fileName: 'release-npm.yml',
      filePath: '.github/workflows/release-npm.yml',
      isManaged: true,
    })
    expect(publishesViaGitHubAction(dir)).toBe(true)
  })
  it('discovers a single custom .yml or .yaml workflow', () => {
    const ymlDir = createRepo({
      'ci.yml': 'run: pnpm test\n',
      'release.yml': 'run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/pkg-*\n',
      'notes.txt': 'pnpm exec release-me workflow-release-npm\n',
    })
    expect(getNpmReleaseWorkflow(ymlDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(publishesViaGitHubAction(ymlDir)).toBe(true)

    const yamlDir = createRepo({
      'publish.yaml': 'run: pnpm exec release-me workflow-release-npm\n',
    })
    expect(getNpmReleaseWorkflow(yamlDir)).toEqual({
      fileName: 'publish.yaml',
      filePath: '.github/workflows/publish.yaml',
      isManaged: false,
    })
  })
  it('throws a clear error when multiple custom workflows run workflow-release-npm', () => {
    const dir = createRepo({
      'release-b.yml': 'run: pnpm exec release-me workflow-release-npm\n',
      'release-a.yaml': 'run: pnpm exec release-me workflow-release-npm\n',
    })
    expect(() => getNpmReleaseWorkflow(dir)).toThrow(
      /\.github\/workflows\/release-a\.yaml, \.github\/workflows\/release-b\.yml/,
    )
  })
})
