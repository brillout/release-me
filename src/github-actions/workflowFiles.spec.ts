import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getWorkflowFilesToInit, type WorkflowFileOptions } from './workflowFiles.ts'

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
})
