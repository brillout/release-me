export { headerPattern, breakingHeaderPattern }

// The header of a commit message, e.g. `fix(some-package): some fix`. Both CHANGELOG.md (see writeChangeLog() in
// ../releaseMe.ts) and the PR title check (see ../github-actions/release-lint/checkPrTitle.ts) parse it with these
// patterns, so that the check agrees with what CHANGELOG.md includes.
//
// The `angular` preset's pattern (see node_modules/conventional-changelog-angular/src/parser.js) plus the `!` of
// Conventional Commits, which marks a breaking change: `feat!: some feature`, `fix(some-package)!: some fix`.
// The `angular` preset's pattern doesn't match them, so CHANGELOG.md would leave them out.
// The groups are the type, the scope, and the subject (the `angular` preset's headerCorrespondence).
const headerPattern = /^(\w*)(?:\((.*)\))?!?: (.*)$/
// A header with `!` gets a BREAKING CHANGES entry in CHANGELOG.md, as a `BREAKING CHANGE:` footer does
const breakingHeaderPattern = /^(\w*)(?:\((.*)\))?!: (.*)$/
