export { getTrustedPublisherManual }
export { getAccessLink }

import pc from '@brillout/picocolors'
import { releaseNpmWorkflowFile, type WorkflowFileRef } from '../workflowFiles.ts'

/** The steps to set up, on npmjs.com, the trusted publisher of the packages `packageNames` for `workflowFile` of the GitHub repository `repo` (e.g. `vikejs/vike`) */
function getTrustedPublisherSteps(
  packageNames: string[],
  repo: string | null,
  workflowFile: WorkflowFileRef = releaseNpmWorkflowFile,
): string[] {
  const [owner, repoName] = repo ? repo.split('/') : []
  const links = packageNames.map(getAccessLink)
  const steps =
    links.length === 1 ? [`   1. Go to ${links[0]}`] : ['   1. Go to:', ...links.map((link) => `        ${link}`)]
  steps.push(`   2. Under ${pc.bold('Trusted Publisher')}, click ${pc.bold('GitHub Actions')} and fill in:`)
  // The fields of npm's form
  const fields: [string, string][] = [
    ['Organization or user', owner ?? '<owner>'],
    ['Repository', repoName ?? '<repo>'],
    ['Workflow filename', workflowFile.fileName],
    ...(workflowFile.environment
      ? [
          ['Environment name', workflowFile.environment === 'dynamic' ? '<environment>' : workflowFile.environment] as [
            string,
            string,
          ],
        ]
      : []),
    ['Allow npm publish', '✅'],
    // `$ npm dist-tag rm` removes the dist-tag that `$ npm publish` requires for commit releases (see ./cli/workflow-release-npm.ts)
    ['Allow npm dist-tag', '✅'],
  ]
  for (const [label, value] of fields) {
    steps.push(`        ${label.padEnd(22)}${pc.bold(value)}`)
  }
  steps.push(`   3. Click ${pc.bold('Set up connection')}`)
  return steps
}

/** The manual steps to set up the trusted publishers of the packages `packageNames` on npmjs.com */
function getTrustedPublisherManual(
  packageNames: string[],
  repo: string | null,
  workflowFile: WorkflowFileRef = releaseNpmWorkflowFile,
): string[] {
  const trustedPublisher = `${
    packageNames.length === 1 ? 'the trusted publisher' : 'the trusted publishers'
  } of ${packageNames.map((p) => pc.cyan(p)).join(', ')}`
  return [
    `Set up ${trustedPublisher} on npmjs.com (or, if ${
      packageNames.length === 1 ? 'it already has one' : 'a package already has one'
    }, check that it matches):`,
    ...getTrustedPublisherSteps(packageNames, repo, workflowFile),
    `   ${pc.bold(
      '⚠️  Use it within 2 days',
    )} to persist the connection (e.g. make a commit release) after creating it (otherwise the connection creation is cancelled)`,
  ]
}

/** The npmjs.com page that lists the trusted publishers of the package `packageName` */
function getAccessLink(packageName: string): string {
  return pc.underline(`https://www.npmjs.com/package/${packageName}/access`)
}
