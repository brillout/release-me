import { describe, expect, it } from 'vitest'
import pc from '@brillout/picocolors'
import { createCommitReleaseStep, getConnectStep } from './connectionSteps.ts'
import { getTrustedPublisherManual } from './trustedPublisher.ts'
import type { PackageJsonStep } from '../packageJsonSteps.ts'
import type { Step } from '../steps.ts'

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
    expect(trustedManual).toContain('Workflow filename     release.yml')
    expect(trustedManual).not.toContain('release-npm.yml')
    expect(trustedManual).not.toContain('Environment name')

    const prodManual = getTrustedPublisherManual(['vike'], repo, { ...customWorkflow, environment: 'production' })
      .map((line) => pc.rm(line))
      .join('\n')
    expect(prodManual).toContain('Environment name      production')
  })
})
