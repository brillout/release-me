export { initCommand }
export { npmConnectionCommand }
export { generateGithubReleasesCommand }

// The commands of release-me that its messages tell the user to run

const initCommand = '$ pnpm exec release-me init'
const npmConnectionCommand = '$ pnpm exec release-me npm-connection'
const generateGithubReleasesCommand = '$ pnpm exec release-me generate-github-releases'
