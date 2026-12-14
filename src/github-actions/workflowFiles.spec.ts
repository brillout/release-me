import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  getGitHubReleaseWorkflow,
  getNpmReleaseWorkflow,
  getWorkflowFilesToInit,
  hasWorkflowDispatch,
  publishesViaGitHubAction,
  workflowFileAlwaysUsesExtraPackages,
  workflowFileHasExtraPackages,
  workflowFileRunsNpmRelease,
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
  it('ignores YAML and shell comments and recognizes folded and block run scalars', () => {
    const commentedDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      # - run: pnpm exec release-me workflow-release-npm',
        '      - run: echo ok # pnpm exec release-me workflow-release-npm',
        '      - run: |',
        '          # pnpm exec release-me workflow-release-npm',
        '          pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(commentedDir)).toBe(null)
    expect(publishesViaGitHubAction(commentedDir)).toBe(false)
    expect(getGitHubReleaseWorkflow(commentedDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const foldedDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: >-',
        '          pnpm exec release-me',
        '          workflow-release-npm --extra-packages npm-dist/cli-*',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(foldedDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const literalDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: |',
        '          # publish step',
        '          pnpm exec release-me   workflow-release-npm',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(literalDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const quotedDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    steps:',
        '      - run: "pnpm exec release-me workflow-release-npm"',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(quotedDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
  })
  it('extracts concrete, mapping, and dynamic job environment on custom npm workflows', () => {
    const plainEnvDir = createRepo({
      'release.yml': [
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm run build',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    environment: production',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(plainEnvDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })

    const mappingEnvDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    environment:',
        '      name: npm-release',
        '      url: https://www.npmjs.com',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(mappingEnvDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'npm-release',
    })

    const dynamicEnvDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    environment: ${{ inputs.env }}',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(dynamicEnvDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'dynamic',
    })

    const nestedEnvVarDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    environment: production',
        '    env:',
        '      environment: testing',
        '      run: pnpm exec release-me workflow-release-npm',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      ].join('\n'),
    })
    const nestedWorkflow = getNpmReleaseWorkflow(nestedEnvVarDir)
    expect(nestedWorkflow).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })
    expect(workflowFileHasExtraPackages(nestedEnvVarDir, nestedWorkflow!)).toBe(true)
    expect(workflowFileRunsNpmRelease(nestedEnvVarDir, nestedWorkflow!)).toBe(true)
  })
  it('handles flow mappings, quoted executables, and ignores echoed commands and job-level env.run', () => {
    const flowDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - { run: "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*",',
        '          env: { RELEASE_TAG: "${{ github.ref_name }}" } }',
      ].join('\n'),
    })
    const flowWorkflow = getNpmReleaseWorkflow(flowDir)
    expect(flowWorkflow).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(workflowFileHasExtraPackages(flowDir, flowWorkflow!)).toBe(true)

    const quotedArgDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec "release-me" workflow-release-npm',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(quotedArgDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const echoAndEnvRunDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    env:',
        '      run: pnpm exec release-me workflow-release-npm',
        '    steps:',
        '      - run: echo "Use pnpm exec release-me workflow-release-npm to publish"',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(echoAndEnvRunDir)).toBe(null)
  })
  it('handles equal-column steps, flow step sequences, shell wrappers, heredocs, YAML aliases, and mixed extras', () => {
    const equalIndentDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    environment: *deploy',
        '    steps:',
        '    - run: exec pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      ].join('\n'),
    })
    const equalWf = getNpmReleaseWorkflow(equalIndentDir)
    expect(equalWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'dynamic',
    })
    expect(workflowFileHasExtraPackages(equalIndentDir, equalWf!)).toBe(true)
    expect(workflowFileAlwaysUsesExtraPackages(equalIndentDir, equalWf!)).toBe(true)

    const inlineStepsDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps: [{ run: "if [ -n $RELEASE_TAG ]; then pnpm exec release-me workflow-release-npm; fi" }]',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(inlineStepsDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const heredocDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: |',
        '          cat >> "$GITHUB_STEP_SUMMARY" <<EOF',
        '          pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
        '          EOF',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(heredocDir)).toBe(null)

    const hereStringDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: |',
        '          IFS=@ read -r pkg version <<< "$RELEASE_TAG"',
        '          pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(hereStringDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const mixedExtrasDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
        '      - run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      ].join('\n'),
    })
    const mixedWf = getNpmReleaseWorkflow(mixedExtrasDir)!
    expect(workflowFileHasExtraPackages(mixedExtrasDir, mixedWf)).toBe(true)
    expect(workflowFileAlwaysUsesExtraPackages(mixedExtrasDir, mixedWf)).toBe(false)
  })
})

describe('hasWorkflowDispatch()', () => {
  const ref = { fileName: 'release.yml', filePath: '.github/workflows/release.yml' }
  it('detects workflow_dispatch under on: in mapping, sequence, and scalar forms and ignores comments', () => {
    expect(hasWorkflowDispatch(createRepo({ 'release.yml': 'on:\n  push:\n  workflow_dispatch:\n' }), ref)).toBe(true)
    expect(hasWorkflowDispatch(createRepo({ 'release.yml': 'on: [push, workflow_dispatch]\n' }), ref)).toBe(true)
    expect(hasWorkflowDispatch(createRepo({ 'release.yml': 'on: workflow_dispatch\n' }), ref)).toBe(true)
    expect(
      hasWorkflowDispatch(
        createRepo({
          'release.yml': [
            'on:',
            '  push:',
            '    tags: ["v*"]',
            '  # workflow_dispatch:',
            'jobs:',
            '  publish:',
            '    if: github.event_name == "workflow_dispatch"',
          ].join('\n'),
        }),
        ref,
      ),
    ).toBe(false)
  })
})
