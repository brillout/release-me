import { afterEach, describe, expect, it, vi } from 'vitest'
import pc from '@brillout/picocolors'
import { createCommitReleaseStep, getConnectStep } from './connectionSteps.ts'
import { getTrustedPublisherManual } from './trustedPublisher.ts'
import { runWorkflow } from '../utils/gh.ts'
import type { PackageJsonStep } from '../packageJsonSteps.ts'
import type { Step } from '../steps.ts'

vi.mock('../utils/gh.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/gh.ts')>()
  return { ...actual, runWorkflow: vi.fn(async () => true) }
})

const repo = 'vikejs/vike'
const getNotPossibleReason = (step: Step, checked: Step[]) => {
  const reason = step.getNotPossibleReason!((s) => checked.includes(s))
  return reason && pc.rm(reason)
}
const getRequiredStep = (requiredByGitHubAction: string): PackageJsonStep => ({
  label: requiredByGitHubAction,
  packageJsonPath: '/package.json',
  run: async () => true,
  manual: null,
  requiredByGitHubAction,
})

describe('createCommitReleaseStep()', () => {
  const connectStep = getConnectStep('vike', repo, null)
  const pushStep: Step = { label: 'Push', run: async () => true, manual: null }
  const repositoryStep = getRequiredStep('"repository" of package.json to be https://github.com/vikejs/vike')
  const getStep = (isWorkflowOnGitHub: boolean, packageJsonSteps: PackageJsonStep[] = []) =>
    createCommitReleaseStep({
      repo,
      allPackageNames: ['vike'],
      connectSteps: [connectStep],
      ghUnavailableReason: null,
      isWorkflowOnGitHub,
      packageJsonSteps,
      pushStep,
    })

  it('requires a new connection', () => {
    expect(getNotPossibleReason(getStep(true), [pushStep])).toBe('no package gets a new connection')
  })
  it('requires release-npm.yml on GitHub', () => {
    expect(getNotPossibleReason(getStep(true), [connectStep])).toBe(null)
    expect(getNotPossibleReason(getStep(false), [connectStep])).toBe("release-npm.yml isn't on GitHub yet")
    expect(getNotPossibleReason(getStep(false), [connectStep, pushStep])).toBe(null)
  })
  it('requires the package.json changes, pushed', () => {
    const step = getStep(true, [repositoryStep])
    expect(getNotPossibleReason(step, [connectStep, pushStep])).toBe(
      'the GitHub Action requires "repository" of package.json to be https://github.com/vikejs/vike',
    )
    expect(getNotPossibleReason(step, [connectStep, repositoryStep])).toBe(
      "the package.json changes aren't on GitHub yet",
    )
    expect(getNotPossibleReason(step, [connectStep, repositoryStep, pushStep])).toBe(null)
  })
  it('propagates a custom workflow file to label, reason, manual CTA, and trusted publisher manual', () => {
    const customWorkflow = { fileName: 'release.yml', filePath: '.github/workflows/release.yml' }
    const step = createCommitReleaseStep({
      repo,
      allPackageNames: ['vike'],
      connectSteps: [connectStep],
      ghUnavailableReason: null,
      isWorkflowOnGitHub: false,
      packageJsonSteps: [],
      pushStep,
      workflowFile: customWorkflow,
    })
    expect(pc.rm(step.label)).toContain('$ gh workflow run release.yml')
    expect(getNotPossibleReason(step, [connectStep])).toBe("release.yml isn't on GitHub yet")
    const manualText = typeof step.manual === 'function' ? step.manual((s) => s === connectStep) : step.manual
    expect(pc.rm(manualText!)).toContain('https://github.com/vikejs/vike/actions/workflows/release.yml')
    expect(pc.rm(manualText!)).toContain('after pushing release.yml')

    const trustedManual = getTrustedPublisherManual(['vike', 'vike-linux-x64'], repo, customWorkflow)
      .map((line) => pc.rm(line))
      .join('\n')
    expect(trustedManual).toMatch(/Workflow filename\s+release\.yml/)
    expect(trustedManual).not.toContain('release-npm.yml')
    expect(trustedManual).not.toContain('Environment name')

    const prodManual = getTrustedPublisherManual(['vike'], repo, { ...customWorkflow, environment: 'production' })
      .map((line) => pc.rm(line))
      .join('\n')
    expect(prodManual).toMatch(/Environment name\s+production/)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('dispatches only the owning wrapper package for a companion package and discloses the actual scope', async () => {
    const customWorkflow = { fileName: 'release.yml', filePath: '.github/workflows/release.yml' }
    const connectCompanion = getConnectStep('cli-linux-x64', 'acme/cli', null, customWorkflow)
    const companionOwners = new Map([['cli-linux-x64', 'cli']])
    const step = createCommitReleaseStep({
      repo: 'acme/cli',
      allPackageNames: ['cli', 'another'],
      companionOwners,
      connectSteps: [connectCompanion],
      ghUnavailableReason: null,
      isWorkflowOnGitHub: true,
      packageJsonSteps: [],
      pushStep: null,
      workflowFile: customWorkflow,
    })

    expect(pc.rm(step.label)).toContain('Commit-release cli (for cli-linux-x64)')
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const ok = await step.run((s) => s === connectCompanion)
    expect(ok).toBe(true)
    expect(runWorkflow).toHaveBeenCalledTimes(1)
    expect(runWorkflow).toHaveBeenCalledWith('acme/cli', 'release.yml', { commit_release__package_name: 'cli' })
    expect(pc.rm(logSpy.mock.calls.map((c) => c.join(' ')).join('\n'))).toContain(
      'will commit-release cli (for cli-linux-x64)',
    )
    logSpy.mockRestore()
  })

  it('dispatches empty input and discloses all packages when every main package is covered', async () => {
    const customWorkflow = { fileName: 'release.yml', filePath: '.github/workflows/release.yml' }
    const connectCompanion = getConnectStep('cli-linux-x64', 'acme/cli', null, customWorkflow)
    const connectAnother = getConnectStep('another', 'acme/cli', null, customWorkflow)
    const companionOwners = new Map([['cli-linux-x64', 'cli']])
    const step = createCommitReleaseStep({
      repo: 'acme/cli',
      allPackageNames: ['cli', 'another'],
      companionOwners,
      connectSteps: [connectCompanion, connectAnother],
      ghUnavailableReason: null,
      isWorkflowOnGitHub: true,
      packageJsonSteps: [],
      pushStep: null,
      workflowFile: customWorkflow,
    })

    expect(pc.rm(step.label)).toContain('all packages (cli, another, cli-linux-x64)')
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const ok = await step.run(() => true)
    expect(ok).toBe(true)
    expect(runWorkflow).toHaveBeenCalledTimes(1)
    expect(runWorkflow).toHaveBeenCalledWith('acme/cli', 'release.yml', { commit_release__package_name: '' })
    expect(pc.rm(logSpy.mock.calls.map((c) => c.join(' ')).join('\n'))).toContain(
      'will commit-release all packages (cli, another, cli-linux-x64)',
    )
    // Partial completion (only the companion connected) dispatches only its owner, never all packages
    vi.mocked(runWorkflow).mockClear()
    const partialOk = await step.run((s) => s === connectCompanion)
    expect(partialOk).toBe(true)
    expect(runWorkflow).toHaveBeenCalledTimes(1)
    expect(runWorkflow).toHaveBeenCalledWith('acme/cli', 'release.yml', { commit_release__package_name: 'cli' })
    logSpy.mockRestore()
  })
})
