import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  getGitHubReleaseWorkflow,
  getNpmReleaseWorkflow,
  getWorkflowFilesToInit,
  hasDryRunGitHubReleaseWorkflow,
  hasWorkflowDispatch,
  publishesViaGitHubAction,
  workflowFileAlwaysUsesExtraPackages,
  workflowFileHasExtraPackages,
  workflowFileRunsNpmRelease,
  type WorkflowFileOptions,
} from './workflowFiles.ts'
import { isExpectedTrustedPublisher } from './release-npm/npmTrust.ts'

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

function publishJob(steps: string | string[], extraLines: string[] = []): string {
  const stepLines = Array.isArray(steps) ? steps : [steps]
  return [
    'jobs:',
    '  publish:',
    '    runs-on: ubuntu-latest',
    ...extraLines.map((line) => `    ${line}`),
    '    steps:',
    ...stepLines.map((line) => `      ${line}`),
    '',
  ].join('\n')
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
    const dir = createRepo({ 'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm') })
    expect(getFileNames(dir, {}, false)).toEqual({ toInit: ['release-github.yml'], skipped: [] })
    expect(getFileNames(dir, {}, true)).toEqual({
      toInit: ['release-github.yml', 'release-lint.yml'],
      skipped: [],
    })
    expect(getFileNames(dir, { npm: true }, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
  })
  it('skips both release-npm.yml and release-github.yml when a single custom release.yml runs both commands', () => {
    const dir = createRepo({
      'release.yml': publishJob([
        '- run: pnpm exec release-me workflow-release-npm',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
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
      'ci.yml': publishJob('- run: pnpm test'),
      'release-npm.yml': publishJob('- run: echo unrelated'),
    })
    expect(getNpmReleaseWorkflow(unrelatedDir)).toBe(null)
    expect(publishesViaGitHubAction(unrelatedDir)).toBe(false)
  })
  it('prefers managed release-npm.yml when present', () => {
    const dir = createRepo({
      'release-npm.yml': publishJob('- run: pnpm exec release-me workflow-release-npm'),
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm'),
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
      'ci.yml': publishJob('- run: pnpm test'),
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/pkg-*'),
      'notes.txt': 'pnpm exec release-me workflow-release-npm\n',
    })
    expect(getNpmReleaseWorkflow(ymlDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(publishesViaGitHubAction(ymlDir)).toBe(true)

    const yamlDir = createRepo({
      'publish.yaml': publishJob('- run: pnpm exec release-me workflow-release-npm'),
    })
    expect(getNpmReleaseWorkflow(yamlDir)).toEqual({
      fileName: 'publish.yaml',
      filePath: '.github/workflows/publish.yaml',
      isManaged: false,
    })
  })
  it('throws a clear error when multiple custom workflows run workflow-release-npm', () => {
    const dir = createRepo({
      'release-b.yml': publishJob('- run: pnpm exec release-me workflow-release-npm'),
      'release-a.yaml': publishJob('- run: pnpm exec release-me workflow-release-npm'),
    })
    expect(() => getNpmReleaseWorkflow(dir)).toThrow(
      /\.github\/workflows\/release-a\.yaml, \.github\/workflows\/release-b\.yml/,
    )
  })
  it('ignores YAML and shell comments and recognizes folded and block run scalars', () => {
    const commentedDir = createRepo({
      'release.yml': publishJob([
        '# - run: pnpm exec release-me workflow-release-npm',
        '- run: echo ok # pnpm exec release-me workflow-release-npm',
        '- run: |',
        '    # pnpm exec release-me workflow-release-npm',
        '    pnpm exec release-me generate-github-releases',
      ]),
    })
    expect(getNpmReleaseWorkflow(commentedDir)).toBe(null)
    expect(publishesViaGitHubAction(commentedDir)).toBe(false)
    expect(getGitHubReleaseWorkflow(commentedDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const foldedDir = createRepo({
      'release.yml': publishJob([
        '- run: >-',
        '    pnpm exec release-me',
        '    workflow-release-npm --extra-packages npm-dist/cli-*',
      ]),
    })
    expect(getNpmReleaseWorkflow(foldedDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const literalDir = createRepo({
      'release.yml': publishJob(['- run: |', '    # publish step', '    pnpm exec release-me   workflow-release-npm']),
    })
    expect(getNpmReleaseWorkflow(literalDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const quotedDir = createRepo({
      'release.yml': publishJob('- run: "pnpm exec release-me workflow-release-npm"'),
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
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  name: npm-release',
        '  url: https://www.npmjs.com',
      ]),
    })
    expect(getNpmReleaseWorkflow(mappingEnvDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'npm-release',
    })

    const dynamicEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', ['environment: ${{ inputs.env }}']),
    })
    expect(getNpmReleaseWorkflow(dynamicEnvDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'dynamic',
    })

    const nestedEnvVarDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*', [
        'environment: production',
        'env:',
        '  environment: testing',
        '  run: pnpm exec release-me workflow-release-npm',
      ]),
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

    const multilineFlowEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment: {',
        '  name: production,',
        '  url: https://example.com',
        '}',
      ]),
    })
    const multilineFlowWf = getNpmReleaseWorkflow(multilineFlowEnvDir)!
    expect(multilineFlowWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })

    const anchoredBlockEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment: &deploy',
        '  name: production',
        '  url: https://example.com',
      ]),
    })
    const anchoredBlockWf = getNpmReleaseWorkflow(anchoredBlockEnvDir)!
    expect(anchoredBlockWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })

    const prodPublisher = {
      id: '123',
      type: 'github',
      file: 'release.yml',
      repository: 'brillout/release-me',
      environment: 'production',
    }
    expect(isExpectedTrustedPublisher(prodPublisher, 'brillout/release-me', multilineFlowWf)).toBe(true)
    expect(isExpectedTrustedPublisher(prodPublisher, 'brillout/release-me', anchoredBlockWf)).toBe(true)

    const nextLineFlowEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  { name: production, url: https://example.com }',
      ]),
    })
    const nextLineFlowWf = getNpmReleaseWorkflow(nextLineFlowEnvDir)!
    expect(nextLineFlowWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })
    expect(isExpectedTrustedPublisher(prodPublisher, 'brillout/release-me', nextLineFlowWf)).toBe(true)

    const nextLineMultilineFlowEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  &deploy {',
        '    name: production,',
        '    url: https://example.com',
        '  }',
      ]),
    })
    const nextLineMultilineFlowWf = getNpmReleaseWorkflow(nextLineMultilineFlowEnvDir)!
    expect(nextLineMultilineFlowWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })
    expect(isExpectedTrustedPublisher(prodPublisher, 'brillout/release-me', nextLineMultilineFlowWf)).toBe(true)

    const nextLineDynamicFlowEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  { name: ${{ inputs.env }}, url: https://example.com }',
      ]),
    })
    expect(getNpmReleaseWorkflow(nextLineDynamicFlowEnvDir)?.environment).toBe('dynamic')

    const unclosedFlowEnvDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
        '    environment: {',
      ].join('\n'),
    })
    expect(getNpmReleaseWorkflow(unclosedFlowEnvDir)?.environment).toBe('dynamic')

    const bareAnchorEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', ['environment: &deploy']),
    })
    expect(getNpmReleaseWorkflow(bareAnchorEnvDir)?.environment).toBeUndefined()

    const nextLineScalarEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', ['environment:', '  production']),
    })
    const nextLineScalarWf = getNpmReleaseWorkflow(nextLineScalarEnvDir)!
    expect(nextLineScalarWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })
    expect(isExpectedTrustedPublisher(prodPublisher, 'brillout/release-me', nextLineScalarWf)).toBe(true)

    const nextLineNameScalarEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  url:',
        '    https://example.com',
        '  name:',
        '    production',
      ]),
    })
    const nextLineNameScalarWf = getNpmReleaseWorkflow(nextLineNameScalarEnvDir)!
    expect(nextLineNameScalarWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
      environment: 'production',
    })
    expect(isExpectedTrustedPublisher(prodPublisher, 'brillout/release-me', nextLineNameScalarWf)).toBe(true)

    const nextLineDynamicEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  ${{ inputs.env }}',
      ]),
    })
    expect(getNpmReleaseWorkflow(nextLineDynamicEnvDir)?.environment).toBe('dynamic')

    const nextLineDynamicNameEnvDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm', [
        'environment:',
        '  name:',
        '    ${{ inputs.env }}',
      ]),
    })
    expect(getNpmReleaseWorkflow(nextLineDynamicNameEnvDir)?.environment).toBe('dynamic')
  })
  it('handles flow mappings, quoted executables, and ignores echoed commands and job-level env.run', () => {
    const flowDir = createRepo({
      'release.yml': publishJob([
        '- { run: "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*",',
        '    env: { RELEASE_TAG: "${{ github.ref_name }}" } }',
      ]),
    })
    const flowWorkflow = getNpmReleaseWorkflow(flowDir)
    expect(flowWorkflow).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(workflowFileHasExtraPackages(flowDir, flowWorkflow!)).toBe(true)

    const quotedArgDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec "release-me" workflow-release-npm'),
    })
    expect(getNpmReleaseWorkflow(quotedArgDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const echoAndEnvRunDir = createRepo({
      'release.yml': publishJob('- run: echo "Use pnpm exec release-me workflow-release-npm to publish"', [
        'env:',
        '  run: pnpm exec release-me workflow-release-npm',
      ]),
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
      'release.yml': publishJob([
        '- run: |',
        '    cat >> "$GITHUB_STEP_SUMMARY" <<EOF',
        '    pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
        '    EOF',
      ]),
    })
    expect(getNpmReleaseWorkflow(heredocDir)).toBe(null)

    const hereStringDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        '    IFS=@ read -r pkg version <<< "$RELEASE_TAG"',
        '    pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      ]),
    })
    expect(getNpmReleaseWorkflow(hereStringDir)).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })

    const mixedExtrasDir = createRepo({
      'release.yml': publishJob([
        '- run: pnpm exec release-me workflow-release-npm',
        '- run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      ]),
    })
    const mixedWf = getNpmReleaseWorkflow(mixedExtrasDir)!
    expect(workflowFileHasExtraPackages(mixedExtrasDir, mixedWf)).toBe(true)
    expect(workflowFileAlwaysUsesExtraPackages(mixedExtrasDir, mixedWf)).toBe(false)
  })
  it('recognizes shell condition commands (if, if !, while, until) for managed updates and custom routing while excluding text', () => {
    const managedConditionDir = createRepo({
      'release-npm.yml': publishJob([
        '- run: |',
        '    if pnpm exec release-me workflow-release-npm; then',
        '      echo published',
        '    else',
        '      exit 1',
        '    fi',
      ]),
    })
    expect(getFileNames(managedConditionDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
    expect(getNpmReleaseWorkflow(managedConditionDir)).toEqual({
      fileName: 'release-npm.yml',
      filePath: '.github/workflows/release-npm.yml',
      isManaged: true,
    })

    const customNegatedConditionDir = createRepo({
      'release.yml': publishJob([
        '- run: if ! pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*; then exit 1; fi',
        '- run: until pnpm exec release-me generate-github-releases; do sleep 1; done',
      ]),
    })
    const customWf = getNpmReleaseWorkflow(customNegatedConditionDir)!
    expect(customWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(publishesViaGitHubAction(customNegatedConditionDir)).toBe(true)
    expect(workflowFileRunsNpmRelease(customNegatedConditionDir, customWf)).toBe(true)
    expect(workflowFileHasExtraPackages(customNegatedConditionDir, customWf)).toBe(true)
    expect(workflowFileAlwaysUsesExtraPackages(customNegatedConditionDir, customWf)).toBe(true)
    expect(getGitHubReleaseWorkflow(customNegatedConditionDir)).toEqual(customWf)
    expect(getFileNames(customNegatedConditionDir, {}, false)).toEqual({ toInit: [], skipped: [] })

    const whileConditionDir = createRepo({
      'release.yml': publishJob('- run: while pnpm exec release-me workflow-release-npm; do break; done'),
    })
    expect(getNpmReleaseWorkflow(whileConditionDir)?.fileName).toBe('release.yml')

    const excludedConditionDir = createRepo({
      'release.yml': publishJob([
        '- run: echo "if pnpm exec release-me workflow-release-npm; then ok; fi"',
        '- run: echo "if env RELEASE_TAG=1 pnpm exec release-me workflow-release-npm; then ok; fi"',
        "- run: echo '$(pnpm exec release-me workflow-release-npm)'",
        '- run: echo "\\$(pnpm exec release-me workflow-release-npm)"',
        '- run: output=$(echo pnpm exec release-me workflow-release-npm)',
        '- run: |',
        '    # if ! pnpm exec release-me workflow-release-npm; then exit 1; fi',
        '    # output=$(pnpm exec release-me workflow-release-npm)',
        '    cat <<EOF',
        '    if pnpm exec release-me workflow-release-npm; then echo ok; fi',
        '    output=$(pnpm exec release-me workflow-release-npm)',
        '    EOF',
      ]),
    })
    expect(getNpmReleaseWorkflow(excludedConditionDir)).toBe(null)
  })
  it('recognizes env wrappers and command substitutions in managed and custom combined workflows', () => {
    const envCmd =
      'if env RELEASE_TAG="$RELEASE_TAG" pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*; then echo done; else exit 1; fi'
    const captureCmd =
      'if output=$(pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-* 2>&1); then echo "$output"; else echo "$output"; exit 1; fi'

    for (const cmd of [envCmd, captureCmd]) {
      const managedDir = createRepo({
        'release-npm.yml': publishJob(`- run: ${cmd.replace(' --extra-packages npm-dist/cli-*', '')}`),
      })
      expect(getFileNames(managedDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
      expect(getNpmReleaseWorkflow(managedDir)).toEqual({
        fileName: 'release-npm.yml',
        filePath: '.github/workflows/release-npm.yml',
        isManaged: true,
      })

      const combinedDir = createRepo({
        'release.yml': publishJob([`- run: ${cmd}`, '- run: pnpm exec release-me generate-github-releases']),
      })
      const wf = getNpmReleaseWorkflow(combinedDir)!
      expect(wf).toEqual({
        fileName: 'release.yml',
        filePath: '.github/workflows/release.yml',
        isManaged: false,
      })
      expect(publishesViaGitHubAction(combinedDir)).toBe(true)
      expect(workflowFileRunsNpmRelease(combinedDir, wf)).toBe(true)
      expect(workflowFileHasExtraPackages(combinedDir, wf)).toBe(true)
      expect(workflowFileAlwaysUsesExtraPackages(combinedDir, wf)).toBe(true)
      expect(getGitHubReleaseWorkflow(combinedDir)).toEqual(wf)
      expect(getFileNames(combinedDir, {}, false)).toEqual({ toInit: [], skipped: [] })
    }

    const envFlagsDir = createRepo({
      'release.yml': publishJob('- run: env -i -u FOO -- BAR=1 pnpm exec release-me workflow-release-npm'),
    })
    expect(getNpmReleaseWorkflow(envFlagsDir)?.fileName).toBe('release.yml')

    const doubleQuotedSubDir = createRepo({
      'release.yml': publishJob('- run: \'msg="$(pnpm exec release-me workflow-release-npm)"\''),
    })
    expect(getNpmReleaseWorkflow(doubleQuotedSubDir)?.fileName).toBe('release.yml')
  })
  it('recognizes YAML anchors on flow step mappings in single-line and multiline flow sequences', () => {
    const singleLineCustomDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps: [ { uses: actions/checkout@v7 }, &publish { run: "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*" } ]',
        '  retry:',
        '    runs-on: ubuntu-latest',
        '    steps: [ *publish ]',
        '  sync:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })
    const singleLineWf = getNpmReleaseWorkflow(singleLineCustomDir)!
    expect(singleLineWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(publishesViaGitHubAction(singleLineCustomDir)).toBe(true)
    expect(workflowFileRunsNpmRelease(singleLineCustomDir, singleLineWf)).toBe(true)
    expect(workflowFileHasExtraPackages(singleLineCustomDir, singleLineWf)).toBe(true)
    expect(workflowFileAlwaysUsesExtraPackages(singleLineCustomDir, singleLineWf)).toBe(true)

    const multilineCustomDir = createRepo({
      'release.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps: [',
        '      { uses: actions/checkout@v7 },',
        '      &publish {',
        '        run: "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*"',
        '      }',
        '    ]',
      ].join('\n'),
    })
    const multilineWf = getNpmReleaseWorkflow(multilineCustomDir)!
    expect(multilineWf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(workflowFileAlwaysUsesExtraPackages(multilineCustomDir, multilineWf)).toBe(true)

    const blockFlowAnchoredDir = createRepo({
      'release.yml': publishJob(
        '- &publish { run: "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*" }',
      ),
    })
    expect(getNpmReleaseWorkflow(blockFlowAnchoredDir)?.fileName).toBe('release.yml')

    const managedAnchoredDir = createRepo({
      'release-npm.yml': [
        'on: [workflow_dispatch]',
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps: [&publish {run: "pnpm exec release-me workflow-release-npm"}]',
      ].join('\n'),
    })
    expect(getFileNames(managedAnchoredDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
    expect(getNpmReleaseWorkflow(managedAnchoredDir)).toEqual({
      fileName: 'release-npm.yml',
      filePath: '.github/workflows/release-npm.yml',
      isManaged: true,
    })
  })
  it('tracks multiline single and double quotes across lines without false positives while keeping real double-quoted substitutions', () => {
    const multilineSingleBacktickDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        "    echo '### Example command",
        '    `pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*`',
        '    \' >> "$GITHUB_STEP_SUMMARY"',
      ]),
    })
    expect(getNpmReleaseWorkflow(multilineSingleBacktickDir)).toBe(null)
    expect(publishesViaGitHubAction(multilineSingleBacktickDir)).toBe(false)

    const multilineSingleSubDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        "    echo '### Example command",
        '    $(pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*)',
        '    \' >> "$GITHUB_STEP_SUMMARY"',
      ]),
    })
    expect(getNpmReleaseWorkflow(multilineSingleSubDir)).toBe(null)

    const multilineDoubleBareDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        '    echo "### Example command',
        '    pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
        '    " >> "$GITHUB_STEP_SUMMARY"',
      ]),
    })
    expect(getNpmReleaseWorkflow(multilineDoubleBareDir)).toBe(null)

    const arrayAndEchoBraceDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        '    arr=(foo pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*)',
        '    echo { pnpm exec release-me workflow-release-npm; }',
        '    echo $(( 1 + 2 ))',
      ]),
    })
    expect(getNpmReleaseWorkflow(arrayAndEchoBraceDir)).toBe(null)

    const multilineDoubleRealSubDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        '    msg="Publishing:',
        '    $(pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*)',
        '    done"',
      ]),
    })
    const doubleSubWf = getNpmReleaseWorkflow(multilineDoubleRealSubDir)!
    expect(doubleSubWf?.fileName).toBe('release.yml')
    expect(workflowFileAlwaysUsesExtraPackages(multilineDoubleRealSubDir, doubleSubWf)).toBe(true)

    const multilineDoubleBacktickDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        '    msg="Publishing:',
        '    `pnpm exec release-me workflow-release-npm`',
        '    done"',
      ]),
    })
    expect(getNpmReleaseWorkflow(multilineDoubleBacktickDir)?.fileName).toBe('release.yml')
  })
  it('recognizes subshells, brace groups, time prefixes, and multiline command substitutions on managed and custom workflows', () => {
    const extraCmd = 'pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*'
    const scripts = [
      [`if ! (${extraCmd}); then exit 1; fi`],
      [`time ${extraCmd}`],
      [`time -p ${extraCmd}`],
      [`{ ${extraCmd}; } | tee release.log`],
      [`if output=$(`, `  # don't break on )`, `  ${extraCmd}); then echo "$output"; fi`],
    ]
    for (const lines of scripts) {
      const customDir = createRepo({
        'release.yml': publishJob([
          '- run: |',
          ...lines.map((l) => `    ${l}`),
          '- run: pnpm exec release-me generate-github-releases',
        ]),
      })
      const wf = getNpmReleaseWorkflow(customDir)!
      expect(wf).toEqual({
        fileName: 'release.yml',
        filePath: '.github/workflows/release.yml',
        isManaged: false,
      })
      expect(workflowFileRunsNpmRelease(customDir, wf)).toBe(true)
      expect(workflowFileHasExtraPackages(customDir, wf)).toBe(true)
      expect(workflowFileAlwaysUsesExtraPackages(customDir, wf)).toBe(true)
      expect(getGitHubReleaseWorkflow(customDir)).toEqual(wf)
      expect(getFileNames(customDir, {}, false)).toEqual({ toInit: [], skipped: [] })

      const managedDir = createRepo({
        'release-npm.yml': publishJob([
          '- run: |',
          ...lines.map((l) => `    ${l.replace(' --extra-packages npm-dist/cli-*', '')}`),
        ]),
      })
      expect(getFileNames(managedDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
      expect(getNpmReleaseWorkflow(managedDir)).toEqual({
        fileName: 'release-npm.yml',
        filePath: '.github/workflows/release-npm.yml',
        isManaged: true,
      })
    }

    const braceExpansionDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/{a,b}'),
    })
    const braceWf = getNpmReleaseWorkflow(braceExpansionDir)!
    expect(braceWf?.fileName).toBe('release.yml')
    expect(workflowFileAlwaysUsesExtraPackages(braceExpansionDir, braceWf)).toBe(true)
  })
  it("handles Bash ANSI-C $'...' quotes with escaped apostrophes and backslashes before publish commands", () => {
    const customDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        "    echo $'### What\\'s new\\n' >> \"$GITHUB_STEP_SUMMARY\"",
        String.raw`    echo $'trailing backslash \\' >> "$GITHUB_STEP_SUMMARY"`,
        '    pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
    })
    const wf = getNpmReleaseWorkflow(customDir)!
    expect(wf).toEqual({
      fileName: 'release.yml',
      filePath: '.github/workflows/release.yml',
      isManaged: false,
    })
    expect(workflowFileRunsNpmRelease(customDir, wf)).toBe(true)
    expect(workflowFileHasExtraPackages(customDir, wf)).toBe(true)
    expect(workflowFileAlwaysUsesExtraPackages(customDir, wf)).toBe(true)

    const managedDir = createRepo({
      'release-npm.yml': publishJob([
        '- run: |',
        "    echo $'### What\\'s new\\n' >> \"$GITHUB_STEP_SUMMARY\"",
        '    pnpm exec release-me workflow-release-npm',
      ]),
    })
    expect(getFileNames(managedDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
    expect(getNpmReleaseWorkflow(managedDir)).toEqual({
      fileName: 'release-npm.yml',
      filePath: '.github/workflows/release-npm.yml',
      isManaged: true,
    })

    const quotedCommandOnlyDir = createRepo({
      'release.yml': publishJob([
        '- run: |',
        "    echo $'### Don\\'t run:\\n`pnpm exec release-me workflow-release-npm`\\n$(pnpm exec release-me workflow-release-npm)'",
      ]),
    })
    expect(getNpmReleaseWorkflow(quotedCommandOnlyDir)).toBe(null)
  })
  it('recognizes YAML anchors on run scalars across block, folded, flow, and managed workflows', () => {
    const cases = [
      publishJob([
        '- run: &publish pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
      publishJob([
        '- run:',
        '    &publish pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
      publishJob([
        '- run: &publish',
        '    >-',
        '      pnpm exec release-me',
        '      workflow-release-npm --extra-packages npm-dist/cli-*',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
      publishJob([
        '- run: &publish >-',
        '    pnpm exec release-me',
        '    workflow-release-npm --extra-packages npm-dist/cli-*',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
      [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps: [ { run: &publish "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*" } ]',
        '  sync:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
      publishJob([
        '- { run: &publish "pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*" }',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
    ]
    for (const content of cases) {
      const dir = createRepo({ 'release.yml': content })
      const wf = getNpmReleaseWorkflow(dir)!
      expect(wf).toEqual({
        fileName: 'release.yml',
        filePath: '.github/workflows/release.yml',
        isManaged: false,
      })
      expect(workflowFileRunsNpmRelease(dir, wf)).toBe(true)
      expect(workflowFileHasExtraPackages(dir, wf)).toBe(true)
      expect(workflowFileAlwaysUsesExtraPackages(dir, wf)).toBe(true)
      expect(getFileNames(dir, {}, false)).toEqual({ toInit: [], skipped: [] })
    }

    const managedDir = createRepo({
      'release-npm.yml': publishJob('- run: &publish pnpm exec release-me workflow-release-npm'),
    })
    expect(getFileNames(managedDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
    expect(getNpmReleaseWorkflow(managedDir)?.isManaged).toBe(true)

    const anchoredEchoDir = createRepo({
      'release.yml': publishJob('- run: &note echo "pnpm exec release-me workflow-release-npm"'),
    })
    expect(getNpmReleaseWorkflow(anchoredEchoDir)).toBe(null)
  })
  it('recognizes timeout/nice wrappers and attached I/O redirections, and excludes dry-run-only GitHub sync workflows', () => {
    const wrappedCases = [
      'timeout 10m pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      'timeout -k 30s --preserve-status 10m pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      'nice -n 5 pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-*',
      'pnpm exec release-me workflow-release-npm>publish.log --extra-packages npm-dist/cli-*',
      'pnpm exec release-me workflow-release-npm&>publish.log --extra-packages npm-dist/cli-*',
      'pnpm exec release-me workflow-release-npm&>>publish.log --extra-packages npm-dist/cli-*',
      'pnpm exec release-me workflow-release-npm>out.log&>err.log --extra-packages npm-dist/cli-*',
      'pnpm exec release-me workflow-release-npm 2>&1 --extra-packages npm-dist/cli-*',
    ]
    for (const cmd of wrappedCases) {
      const customDir = createRepo({ 'release.yml': publishJob(`- run: ${cmd}`) })
      const wf = getNpmReleaseWorkflow(customDir)!
      expect(wf?.fileName).toBe('release.yml')
      expect(workflowFileAlwaysUsesExtraPackages(customDir, wf)).toBe(true)

      const managedDir = createRepo({
        'release-npm.yml': publishJob(`- run: ${cmd.replace(' --extra-packages npm-dist/cli-*', '')}`),
      })
      expect(getFileNames(managedDir, {}, false)).toEqual({ toInit: ['release-npm.yml'], skipped: [] })
      expect(getNpmReleaseWorkflow(managedDir)?.isManaged).toBe(true)
    }

    const quotedRedirectDir = createRepo({
      'release.yml': publishJob('- run: pnpm exec release-me "workflow-release-npm&>publish.log"'),
    })
    expect(getNpmReleaseWorkflow(quotedRedirectDir)).toBe(null)

    const dryRunOnlyDir = createRepo({
      'preview.yml': [
        'on: [workflow_dispatch]',
        'jobs:',
        '  preview:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases --dry-run',
      ].join('\n'),
    })
    expect(getGitHubReleaseWorkflow(dryRunOnlyDir)).toBe(null)
    expect(hasDryRunGitHubReleaseWorkflow(dryRunOnlyDir)).toBe(true)
    expect(getFileNames(dryRunOnlyDir, {}, false)).toEqual({
      toInit: ['release-npm.yml', 'release-github.yml'],
      skipped: [],
    })

    const managedDryRunDir = createRepo({
      'release-github.yml': publishJob('- run: pnpm exec release-me generate-github-releases --dry-run'),
    })
    expect(hasDryRunGitHubReleaseWorkflow(managedDryRunDir)).toBe(false)

    const previewPlusRealDir = createRepo({
      'preview.yml': publishJob('- run: pnpm exec release-me generate-github-releases --dry-run'),
      'release.yml': publishJob([
        '- run: pnpm exec release-me workflow-release-npm',
        '- run: pnpm exec release-me generate-github-releases',
      ]),
    })
    expect(getGitHubReleaseWorkflow(previewPlusRealDir)?.fileName).toBe('release.yml')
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
