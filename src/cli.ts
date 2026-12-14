#!/usr/bin/env node

import { Argument, InvalidArgumentError, program } from 'commander'
import pc from '@brillout/picocolors'
import { releaseMe, type ReleaseTarget, type ReleaseType, releaseTypes } from './releaseMe.ts'
import { generateGithubReleasesCommand } from './github-actions/commands.ts'
import { DEFAULT_BRANCH } from './github-actions/utils/git.ts'
import { init } from './github-actions/init.ts'
import { npmConnection } from './github-actions/npmConnection.ts'
import { workflowReleaseNpm } from './github-actions/release-npm/cli/workflow-release-npm.ts'
import { workflowReleaseLint } from './github-actions/release-lint/cli/workflow-release-lint.ts'
import { generateGithubReleases } from './github-actions/release-github/cli/generate-github-releases.ts'
import { deleteAllGithubReleases } from './github-actions/release-github/cli/delete-all-github-releases.ts'

program
  .name('release-me')
  .usage('[options] <release-target>')
  .showHelpAfterError()
  .allowExcessArguments(false)
  // The options after a command are the command's (e.g. `$ release-me delete-all-github-releases --yes`), not the program's
  .enablePositionalOptions()
  .addArgument(new Argument('<release-target>').argParser(parseReleaseTarget))
  .option(
    '--force',
    `skip validation — release even in unexpected situations (e.g. if the release contains no CHANGELOG.md entry, or if HEAD isn't up-to-date with origin/${DEFAULT_BRANCH})`,
  )
  .option('--yes', 'skip confirmation — release without prompting the user to confirm the release')
  .addHelpText(
    'after',
    [
      '',
      'Examples:',
      '  $ pnpm exec release-me patch                        # bump patch semver',
      '  $ pnpm exec release-me minor                        # bump minor semver',
      '  $ pnpm exec release-me major                        # bump major semver',
      '  $ pnpm exec release-me commit                       # out-of-band release (as x.y.z-commit-123456 without npm tag)',
      '  $ pnpm exec release-me v${major}.${minor}.${patch}  # release specific version',
    ].join('\n'),
  )
  .action(async (releaseTarget: ReleaseTarget, options: { force?: true; yes?: true }) => {
    await releaseMe({ releaseTarget, force: !!options.force, yes: !!options.yes }, process.cwd())
  })

program
  .command('init')
  .description(
    `Create or update the GitHub Actions of release-me (default: the ones already set up, or else all of them), and set up the rest (it lists the steps first), see ${pc.underline(
      'https://github.com/brillout/release-me#get-started',
    )}.`,
  )
  .option('--npm', 'the GitHub Action .github/workflows/release-npm.yml that publishes to npm')
  .option(
    '--github',
    'the GitHub Action .github/workflows/release-github.yml that syncs GitHub Releases with CHANGELOG.md',
  )
  .option(
    '--lint',
    'the GitHub Action .github/workflows/release-lint.yml that checks the title of PRs (only for monorepos)',
  )
  .action(init)

program
  .command('npm-connection')
  .description(
    "Show the npm <=> GitHub connection of each package (npm's trusted publisher), and fix it (npm asks for 2FA).",
  )
  .option('--manual', 'show how to fix it yourself on npmjs.com, instead of fixing it')
  .action(async (options: { manual?: true }) => {
    await npmConnection({ manual: !!options.manual })
  })

// Run by the GitHub Action (see ./github-actions/workflowFiles.ts)
program
  .command('workflow-release-npm', { hidden: true })
  .option('--extra-packages <dirs...>', 'additional staged package directories to publish before the main package(s)')
  .action(async (options: { extraPackages?: string[] }) => {
    await workflowReleaseNpm(options)
  })
program.command('workflow-release-lint', { hidden: true }).action(workflowReleaseLint)

// Run by the GitHub Action (see ./github-actions/workflowFiles.ts), and locally to preview or backfill
program
  .command('generate-github-releases')
  .description(
    `Create, update, and delete GitHub Releases so that they match CHANGELOG.md (see ${pc.underline(
      'https://github.com/brillout/release-me#github-action-github-release',
    )}).`,
  )
  .argument('[packages...]', 'the packages to sync, by name or directory (default: all packages)')
  .option('--dry-run', 'only log the changes, without making them')
  .action(async (packageArgs: string[], options: { dryRun?: true }) => {
    await generateGithubReleases({ packageArgs, dryRun: !!options.dryRun })
  })

program
  .command('delete-all-github-releases')
  .description(
    `⚠️  Delete all GitHub Releases of the repository (CHANGELOG.md and Git tags are kept: ${pc.bold(
      generateGithubReleasesCommand,
    )} re-creates them).`,
  )
  .option('--dry-run', 'only log the deletions, without making them')
  .option('--yes', 'skip confirmation')
  .action(async (options: { dryRun?: true; yes?: true }) => {
    await deleteAllGithubReleases({ dryRun: !!options.dryRun, yes: !!options.yes })
  })

await program.parseAsync()

function parseReleaseTarget(releaseTarget: string): ReleaseTarget {
  if (releaseTarget.startsWith('v') || releaseTypes.includes(releaseTarget as ReleaseType)) {
    return releaseTarget as ReleaseTarget
  }
  throw new InvalidArgumentError(`Expected ${releaseTypes.join(', ')}, or a version (e.g. v1.2.3).`)
}
