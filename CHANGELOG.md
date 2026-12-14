## [0.5.19](https://github.com/brillout/release-me/compare/v0.5.18...v0.5.19) (2026-12-14)


### Bug Fixes

* clearer release lint error for a title without scope that modifies several packages ([#62](https://github.com/brillout/release-me/issues/62)) ([324f19b](https://github.com/brillout/release-me/commit/324f19b330add68ba43176aebbd2f0d7fd5417d5))



## [0.5.18](https://github.com/brillout/release-me/compare/v0.5.17...v0.5.18) (2026-12-14)


### Bug Fixes

* support the `!` of breaking changes, e.g. `feat!: some feature` ([#60](https://github.com/brillout/release-me/issues/60)) ([8bea57a](https://github.com/brillout/release-me/commit/8bea57a37867da6feda2360912eec10e0f3bc883))



## [0.5.17](https://github.com/brillout/release-me/compare/v0.5.16...v0.5.17) (2026-12-13)


### Features

* a commit's scope can list several packages, e.g. `fix(some-package,other-package): some fix` ([#59](https://github.com/brillout/release-me/issues/59)) ([f0db6ea](https://github.com/brillout/release-me/commit/f0db6eaae6c5f080f6a16ba09a10f3077d8fea01))



## [0.5.16](https://github.com/brillout/release-me/compare/v0.5.15...v0.5.16) (2026-12-10)


### Bug Fixes

* `$ pnpm exec release-me` no longer shows `$ gh run view <id>` after the link to the GitHub Action run ([#58](https://github.com/brillout/release-me/issues/58)) ([7c5c35c](https://github.com/brillout/release-me/commit/7c5c35c1e950f63d2e890b491e685e272ee9ab49))



## [0.5.15](https://github.com/brillout/release-me/compare/v0.5.14...v0.5.15) (2026-12-10)


### Bug Fixes

* `$ pnpm exec release-me commit` says it is releasing, not that it released ([#56](https://github.com/brillout/release-me/issues/56)) ([7032531](https://github.com/brillout/release-me/commit/70325319c19cddaa198b1350c2290b587c88c77b))
* `$ pnpm exec release-me` says it is releasing, and links to the npm versions and the GitHub Action run ([#57](https://github.com/brillout/release-me/issues/57)) ([4103732](https://github.com/brillout/release-me/commit/410373224c65da8e8a64d96df2dcf5a45819c367))



## [0.5.14](https://github.com/brillout/release-me/compare/v0.5.13...v0.5.14) (2026-12-10)


### Bug Fixes

* `$ pnpm exec release-me commit` links to the package's npm versions and to the GitHub Action run ([#55](https://github.com/brillout/release-me/issues/55)) ([3c59a92](https://github.com/brillout/release-me/commit/3c59a92985b1cf94f70eba6c32f4b86ecefacb9e))
* when release-npm.yml lacks the npm <=> GitHub connection, recommend `$ pnpm exec release-me npm-connection` ([#54](https://github.com/brillout/release-me/issues/54)) ([4dbede6](https://github.com/brillout/release-me/commit/4dbede6cbc0653768092dfe00360743fa4d1a224))



## [0.5.13](https://github.com/brillout/release-me/compare/v0.5.12...v0.5.13) (2026-12-10)


### Features

* GitHub Action check-pr-title.yml that fails pull requests whose title adds the wrong CHANGELOG.md entries ([#52](https://github.com/brillout/release-me/issues/52)) ([ca3d52f](https://github.com/brillout/release-me/commit/ca3d52f14b1f5321022c13e224db026b12e9c294))



## [0.5.12](https://github.com/brillout/release-me/compare/v0.5.11...v0.5.12) (2026-11-30)


### Bug Fixes

* clarify how to re-publish a stable release in the input `ref`'s description ([#39](https://github.com/brillout/release-me/issues/39)) ([d83645c](https://github.com/brillout/release-me/commit/d83645c8e9a6abae58642a25f32bec267196726a))
* improve workflows ([fc06176](https://github.com/brillout/release-me/commit/fc061764f2256fd71c7973e6236266e3b406e671))
* imrpove & stablize workflow files ([586812d](https://github.com/brillout/release-me/commit/586812d02ece565ba8015b7b311a96a946261568))
* release-me commit messages start with `release-me:` ([#36](https://github.com/brillout/release-me/issues/36)) ([663efb7](https://github.com/brillout/release-me/commit/663efb77d4c73cf47bd230e8353af0045feace62))
* the GitHub Actions use the latest Node.js LTS ([#37](https://github.com/brillout/release-me/issues/37)) ([af8cdae](https://github.com/brillout/release-me/commit/af8cdaea62cc83b708eaac0373eada738b004bd5))
* the package field's error message refers to the fields by their new labels ([#42](https://github.com/brillout/release-me/issues/42)) ([fb47440](https://github.com/brillout/release-me/commit/fb4744010d52fdd05e40bdf5a0ea6534fa342dec))
* update & stablize workflow files ([64a20a3](https://github.com/brillout/release-me/commit/64a20a30f91a9f26aafef4dea85d2a6ad32a134b))


### Features

* releases update and commit outdated workflow files instead of aborting ([#34](https://github.com/brillout/release-me/issues/34)) ([bef6539](https://github.com/brillout/release-me/commit/bef653948e51a95d1a3d3972df9d62faec3e7d00))



## [0.5.11](https://github.com/brillout/release-me/compare/v0.5.10...v0.5.11) (2026-11-29)


### Bug Fixes

* use the current name of a renamed or transferred GitHub repository ([#32](https://github.com/brillout/release-me/issues/32)) ([1d7fac8](https://github.com/brillout/release-me/commit/1d7fac8e41d4d233944176a1de65b4bdfe5050c8))



## [0.5.10](https://github.com/brillout/release-me/compare/v0.5.9...v0.5.10) (2026-11-28)


### Bug Fixes

* accept @brillout/release-me in the dependencies (not only in the devDependencies) ([0980222](https://github.com/brillout/release-me/commit/098022298b6ff3d210b61cebc3b1878f375029aa))
* init's commit message when it only changes package.json files ([0281124](https://github.com/brillout/release-me/commit/02811245887c6b37f5237da4428d3e99a6a0c18e))


### Features

* init adds @brillout/release-me to the devDependencies of the root package.json (instead of aborting) ([c6ab29c](https://github.com/brillout/release-me/commit/c6ab29c22216cc4605e2767a5d57fc1ab5b4386f))
* init and npm-connection abort if package.json#packageManager isn't pnpm (release-me only supports pnpm) ([2e55ebf](https://github.com/brillout/release-me/commit/2e55ebf6600534ddb7fc4fab6e38c158f23390b8))
* init asks what to do with a private package that has a release script (make it public, or don't release it) instead of aborting ([c48aa33](https://github.com/brillout/release-me/commit/c48aa33528b533fc9fb54678cca826c7e274d19a))
* init fetches origin first, so that it tells upfront when the push isn't possible (`origin` has new commits) ([0557438](https://github.com/brillout/release-me/commit/055743892c687637c13097994509becc23a4ee5a))
* init tells how to fix a rejected push (`$ git pull --rebase`) ([e437896](https://github.com/brillout/release-me/commit/e43789637f676226af71222e15ce52fdb59107c4))



## [0.5.9](https://github.com/brillout/release-me/compare/v0.5.8...v0.5.9) (2026-11-28)


### Features

* init runs the setup steps on behalf of the user, and `npm-connection` shows and fixes the npm connections ([#29](https://github.com/brillout/release-me/issues/29)) ([4b0ca20](https://github.com/brillout/release-me/commit/4b0ca20a4f76f78d10ae6ca3ad46adc913007590))



## [0.5.8](https://github.com/brillout/release-me/compare/v0.5.7...v0.5.8) (2026-11-26)


### Bug Fixes

* log info instead of warning when the npm dist-tag commit can't be removed ([#28](https://github.com/brillout/release-me/issues/28)) ([6e83089](https://github.com/brillout/release-me/commit/6e8308995704df183b4d46bc42853a4da355ce51))



## [0.5.7](https://github.com/brillout/release-me/compare/v0.5.6...v0.5.7) (2026-11-26)


### Bug Fixes

* rename workflows to "Release Npm" and "Release GitHub" ([#27](https://github.com/brillout/release-me/issues/27)) ([3311113](https://github.com/brillout/release-me/commit/3311113a60c1e2f28a04fd9d298a69402214865c))



## [0.5.6](https://github.com/brillout/release-me/compare/v0.5.5...v0.5.6) (2026-11-26)


### Bug Fixes

* the GitHub Action builds a package after the workspace packages it depends on ([#26](https://github.com/brillout/release-me/issues/26)) ([db15c07](https://github.com/brillout/release-me/commit/db15c07739d966327556ccf1e889305ddb721998))



## [0.5.5](https://github.com/brillout/release-me/compare/v0.5.4...v0.5.5) (2026-11-26)


### Bug Fixes

* `github-release-sync` warns instead of failing when it only skipped releases ([#25](https://github.com/brillout/release-me/issues/25)) ([5278531](https://github.com/brillout/release-me/commit/52785316d25068d2327416f56d9444dc35196608))



## [0.5.4](https://github.com/brillout/release-me/compare/v0.5.3...v0.5.4) (2026-11-26)


### Bug Fixes

* `release-github.yml` skips the dependencies' install scripts ([#24](https://github.com/brillout/release-me/issues/24)) ([a347aad](https://github.com/brillout/release-me/commit/a347aad9ccf224e93cd041474c56de277fee4002))



## [0.5.3](https://github.com/brillout/release-me/compare/v0.5.2...v0.5.3) (2026-11-26)


### Bug Fixes

* `github-release-sync` syncs all other releases when GitHub refuses to create a missing tag ([#23](https://github.com/brillout/release-me/issues/23)) ([f9bc3ed](https://github.com/brillout/release-me/commit/f9bc3ed9b6a67e0f113f06802ee2b0736ae3bbb8))



## [0.5.2](https://github.com/brillout/release-me/compare/v0.5.1...v0.5.2) (2026-11-26)


### Bug Fixes

* explain how to set up npm's trusted publisher when the GitHub Action can't authenticate ([#22](https://github.com/brillout/release-me/issues/22)) ([c0f2bbf](https://github.com/brillout/release-me/commit/c0f2bbfb1d2ec31b0c1e9c095901158b92139e52))
* name GitHub Releases `<package>@<version>` ([#21](https://github.com/brillout/release-me/issues/21)) ([beabfd5](https://github.com/brillout/release-me/commit/beabfd52c766fb5bc17c9fcc88ff0941b638e63e))
* only <ENTER> confirms the release ([#20](https://github.com/brillout/release-me/issues/20)) ([dee72c8](https://github.com/brillout/release-me/commit/dee72c87215a41d31849ef8d9b0c9e3897001d49))



## [0.5.1](https://github.com/brillout/release-me/compare/v0.5.0...v0.5.1) (2026-11-26)


### Bug Fixes

* include the commits scoped to the package in its CHANGELOG.md, even if they don't modify its root directory ([#18](https://github.com/brillout/release-me/issues/18)) ([fa821f1](https://github.com/brillout/release-me/commit/fa821f14bc3bd53f5f4421b62c2f70ca59156f41))
* push a local release's commit and tag atomically ([#14](https://github.com/brillout/release-me/issues/14)) ([b182f0a](https://github.com/brillout/release-me/commit/b182f0a6c8810b2451f83aa3f00a23d66c81ea35))


### Features

* keep GitHub Releases in sync with CHANGELOG.md ([#12](https://github.com/brillout/release-me/issues/12)) ([8aaf004](https://github.com/brillout/release-me/commit/8aaf004f3bf5005e375407f664698204522ceaa8))
* without GitHub token, `github-release-sync` links to the Run workflow button ([#19](https://github.com/brillout/release-me/issues/19)) ([dddbe22](https://github.com/brillout/release-me/commit/dddbe2224290cfbf2a84141827e188502a4c4aee))



# [0.5.0](https://github.com/brillout/release-me/compare/v0.4.19...v0.5.0) (2026-11-26)


### Features

* publish via GitHub Action using npm trusted publishing ([#7](https://github.com/brillout/release-me/issues/7)) ([2ceb172](https://github.com/brillout/release-me/commit/2ceb17236534cb1b6cca76a67c0124c0b2927189))


### BREAKING CHANGES

* In a monorepo, add `@brillout/release-me` to the `devDependencies` of the root `package.json` and remove it from all other `package.json`, see https://github.com/brillout/release-me#monorepo



## [0.4.19](https://github.com/brillout/release-me/compare/v0.4.18...v0.4.19) (2026-10-04)


### Bug Fixes

* log info instead of error when lacking permission to remove npm tag ([#6](https://github.com/brillout/release-me/issues/6)) ([b163612](https://github.com/brillout/release-me/commit/b163612440c8ff1032505e29ca4a2e3e935d3617))



## [0.4.18](https://github.com/brillout/release-me/compare/v0.4.17...v0.4.18) (2026-09-16)


### Bug Fixes

* don't hang on pnpm's node_modules purge prompt when bumping pnpm-lock.yaml ([#5](https://github.com/brillout/release-me/issues/5)) ([672a9e7](https://github.com/brillout/release-me/commit/672a9e7e92756ba51ff7642f71ab77e0c1dafee9))



## [0.4.17](https://github.com/brillout/release-me/compare/v0.4.16...v0.4.17) (2026-09-16)


### Bug Fixes

* don't fail commit release when the npm tag can't be removed ([#4](https://github.com/brillout/release-me/issues/4)) ([8644adf](https://github.com/brillout/release-me/commit/8644adf6d84084a68d8c46a4ffc418f31796a934))



## [0.4.16](https://github.com/brillout/release-me/compare/v0.4.15...v0.4.16) (2026-06-28)


### Bug Fixes

* anchor CHANGELOG.md ([50243dc](https://github.com/brillout/release-me/commit/50243dca31a36a9d88e7c8456902545b6fb0e5cd))



## [0.4.15](https://github.com/brillout/release-me/compare/v0.4.14...v0.4.15) (2026-04-20)


### Bug Fixes

* fix new line regression (2) ([63aebfc](https://github.com/brillout/release-me/commit/63aebfc151e7de11b5f2962636eec6e7f552d338))



## [0.4.14](https://github.com/brillout/release-me/compare/v0.4.13...v0.4.14) (2026-04-20)


### Bug Fixes

* fix new line regression ([ea88afa](https://github.com/brillout/release-me/commit/ea88afa7a89bcc98b67cc2b93d8bc1ada6de7969))



## [0.4.13](https://github.com/brillout/release-me/compare/v0.4.12...v0.4.13) (2026-03-05)


### Bug Fixes

* improve error message ([b028a83](https://github.com/brillout/release-me/commit/b028a839ce5070e6e1fcf55e4ac32cc7bda6c286))



## [0.4.12](https://github.com/brillout/release-me/compare/v0.4.11...v0.4.12) (2025-12-15)


### Bug Fixes

* log bump pnpm lock ([92bd0b9](https://github.com/brillout/release-me/commit/92bd0b9381f681fd4ecf04b07ce8b3eeba38d575))



## [0.4.11](https://github.com/brillout/release-me/compare/v0.4.10...v0.4.11) (2025-12-14)


### Bug Fixes

* fix package ([88899f2](https://github.com/brillout/release-me/commit/88899f26d70f6f7ad4d29997a877e7a3cb556260))



## [0.4.10](https://github.com/brillout/release-me/compare/v0.4.9...v0.4.10) (2025-12-14)


### Bug Fixes

* build before publish ([a085057](https://github.com/brillout/release-me/commit/a0850574f4c36251f25e006aa959d51516b69dd7))



## [0.4.9](https://github.com/brillout/release-me/compare/v0.4.8...v0.4.9) (2025-12-11)


### Bug Fixes

* publish first, the bump & commit ([206d425](https://github.com/brillout/release-me/commit/206d425246b00068cfee86d5e8c3f1895d277f6b))



## [0.4.8](https://github.com/brillout/release-me/compare/v0.4.7...v0.4.8) (2025-07-08)


### Bug Fixes

* don't abort upon empty changelog for first release ([c8df077](https://github.com/brillout/release-me/commit/c8df077a99f5334de7a3266dd505626f6f918b3e))



## [0.4.7](https://github.com/brillout/release-me/compare/v0.4.5...v0.4.7) (2025-07-01)


### Bug Fixes

* re-release ([dfc9a78](https://github.com/brillout/release-me/commit/dfc9a781dfa022fc43202d5e1ec34ee810c7caa0))


### Features

* new CLI option --yes and improve --force ([f7ca5aa](https://github.com/brillout/release-me/commit/f7ca5aad253e3d593f214c8699d29557d823bec2))



## [0.4.5](https://github.com/brillout/release-me/compare/v0.4.4...v0.4.5) (2025-05-25)


### Bug Fixes

* @brillout/picocolors@^1.0.26 ([c291a77](https://github.com/brillout/release-me/commit/c291a77c6e687f65527ff0223b882ab15fb41449))
* @brillout/picocolors@^1.0.28 ([5c19baf](https://github.com/brillout/release-me/commit/5c19baf0d40153e6bb08f83bfc813443cf66133f))



## [0.4.4](https://github.com/brillout/release-me/compare/v0.4.3...v0.4.4) (2025-05-25)


### Bug Fixes

* conventional-changelog@^7.0.2 ([8802b4a](https://github.com/brillout/release-me/commit/8802b4a2f3941a78986d2ce61513622661973f98))


### Features

* scope ([f2e8564](https://github.com/brillout/release-me/commit/f2e8564f8ddd43b9b4cc985767eab8ed1dd2622d))



## [0.4.3](https://github.com/brillout/release-me/compare/v0.4.2...v0.4.3) (2024-12-25)


### Bug Fixes

* add wrong usage error ([4c024d1](https://github.com/brillout/release-me/commit/4c024d1ccf355681470793fefda2ca0d8d4b9889))



## [0.4.2](https://github.com/brillout/release-me/compare/v0.4.1...v0.4.2) (2024-09-17)


### Bug Fixes

* add flag pnpm publish --no-git-checks ([197902c](https://github.com/brillout/release-me/commit/197902cf8e2b092698f32d6178a9bd1c0b561cb6))



## [0.4.1](https://github.com/brillout/release-me/compare/v0.4.0...v0.4.1) (2024-09-09)


### Bug Fixes

* increase timeout ([9464e09](https://github.com/brillout/release-me/commit/9464e09b167d801183f3a32aa78e038ba7bf1b86))
* publish with pnpm instead of npm ([#3](https://github.com/brillout/release-me/issues/3)) ([3b77a89](https://github.com/brillout/release-me/commit/3b77a89ad68da1bf72005ade9394633c5bfc1390))



# [0.4.0](https://github.com/brillout/release-me/compare/v0.3.10...v0.4.0) (2024-07-25)


### Bug Fixes

* only replace PROJECT_VERSION inside package files ([5a3721a](https://github.com/brillout/release-me/commit/5a3721a5c63263b087c37b3f869e3a343cd0a7d5))
* update PROJECT_VERSION inside PROJECT_VERSION.ts instead of ([6f59842](https://github.com/brillout/release-me/commit/6f59842042da4a9526c0598a5a303732d2944ae3))


### BREAKING CHANGES

* rename projectInfo.ts to PROJECT_VERSION.ts



## [0.3.10](https://github.com/brillout/release-me/compare/v0.3.9...v0.3.10) (2024-07-25)


### Bug Fixes

* improve PROJECT_VERSION handling ([4bd7dd2](https://github.com/brillout/release-me/commit/4bd7dd2160a11d7e328e428c25e3d244784ee268))



## [0.3.9](https://github.com/brillout/release-me/compare/v0.3.8...v0.3.9) (2024-05-28)


### Bug Fixes

* fix first usage ([43906a0](https://github.com/brillout/release-me/commit/43906a05dd6ba4ae0826be63c0eff4ff7dccd1ce))



## [0.3.8](https://github.com/brillout/release-me/compare/v0.3.7...v0.3.8) (2024-05-27)


### Bug Fixes

* also clean git tag ([04094fc](https://github.com/brillout/release-me/commit/04094fcdfe3e0bdcb02cf96287d97967820a0be0))
* also clean upon error ([734c75a](https://github.com/brillout/release-me/commit/734c75afa46dbccfd66d8671ba30b15b430e75c5))
* avoid infinite clean loop ([230db97](https://github.com/brillout/release-me/commit/230db97d6179e31085b2073a57dfebe9bcf2dc19))
* fix error catch ([db16061](https://github.com/brillout/release-me/commit/db160616fc92d694ca3327c00cd982c29c14f7e5))
* fix release reverting ([0786cb2](https://github.com/brillout/release-me/commit/0786cb29e546fdc243d4adf8fa554b6054d6149c))
* improve err msg ([29c987e](https://github.com/brillout/release-me/commit/29c987e032654ae187a4d07db77fd9c47be27196))
* only revert if there are uncommitted changes ([062c285](https://github.com/brillout/release-me/commit/062c285303eed1c52617c04afc7ef7ea99d5314a))
* use more reliable origin/main check ([3fa1829](https://github.com/brillout/release-me/commit/3fa1829a51fa72dd79838bb58457759385b39125))



## [0.3.7](https://github.com/brillout/release-me/compare/v0.3.6...v0.3.7) (2024-04-24)


### Bug Fixes

* improve logging ([45281ff](https://github.com/brillout/release-me/commit/45281ffe1bc23549a6bbb4679e7485ee7ae4a972))
* re-use undo logic ([26288b3](https://github.com/brillout/release-me/commit/26288b314cda5f45cfe7903bfc4ad8f53b901ede))



## [0.3.6](https://github.com/brillout/release-me/compare/v0.3.5...v0.3.6) (2024-04-24)


### Bug Fixes

* minor logging fix ([9adf4aa](https://github.com/brillout/release-me/commit/9adf4aa6c15f80c305cb1a385fcdefc471085294))



## [0.3.5](https://github.com/brillout/release-me/compare/v0.3.4...v0.3.5) (2024-04-24)


### Bug Fixes

* improve logging ([5f5b531](https://github.com/brillout/release-me/commit/5f5b5317039214445b9bf20cfebc8876e1fda79b))



## [0.3.4](https://github.com/brillout/release-me/compare/v0.3.3...v0.3.4) (2024-04-23)


### Bug Fixes

* re-enable empty release commits ([872f979](https://github.com/brillout/release-me/commit/872f979c4c3ca942f941bd3dca2e35fd5e4a665b))



## [0.3.3](https://github.com/brillout/release-me/compare/v0.3.2...v0.3.3) (2024-04-23)


### Bug Fixes

* always use --no-pager ([b8e8d0d](https://github.com/brillout/release-me/commit/b8e8d0d701293fdc210a3d2fd67d9da55dc33939))
* fix changelog preview ([169853b](https://github.com/brillout/release-me/commit/169853b9fee5354881228ae80454a2d934b4d92b))



## [0.3.2](https://github.com/brillout/release-me/compare/v0.3.1...v0.3.2) (2024-04-23)


### Bug Fixes

* swallow git fetch "error" ([08c8611](https://github.com/brillout/release-me/commit/08c8611756f0af109bd36c9d836512b726030622))



## [0.3.1](https://github.com/brillout/release-me/compare/v0.3.0...v0.3.1) (2024-04-23)


### Bug Fixes

* CHANGELOG.md path ([1d6dc10](https://github.com/brillout/release-me/commit/1d6dc1080230c4652c84b48f59ad18b9b7647dbb))
* fix monorepo analysis ([97239b3](https://github.com/brillout/release-me/commit/97239b3d73c070b5c3269f9676c4a2e864468b82))
* improve analysis log ([f9b3347](https://github.com/brillout/release-me/commit/f9b334798cf21e7109b78524ecef19ae8fd2b212))
* improve err msg ([f4bd1b8](https://github.com/brillout/release-me/commit/f4bd1b85aa1eea53a583456f19475036f97f5818))
* minor err msg improvement ([f5fab4f](https://github.com/brillout/release-me/commit/f5fab4f6652c72a51c552836702d54f732b5377b))
* use git ls-files instead of pnpm-workspace.yaml ([6ed5e1d](https://github.com/brillout/release-me/commit/6ed5e1d27ad56b31314dac1e5529f3de9117840e))



# [0.3.0](https://github.com/brillout/release-me/compare/v0.2.4...v0.3.0) (2024-04-22)


### Bug Fixes

* improve CLI help ([bd50ff8](https://github.com/brillout/release-me/commit/bd50ff8af9ee1466e5ca36654ac8c703bf89110e))
* remove --dev ([5653ce2](https://github.com/brillout/release-me/commit/5653ce29e51803c685cc12fd495c02ff45858b24))


### Features

* remove --git-tag-prefix arg; automatically determine it ([dec181a](https://github.com/brillout/release-me/commit/dec181a2b6cba9c2e63750035975b99dcc59e2a1))


### BREAKING CHANGES

* remove superfluous/unused CLI arguments


## [0.2.4](https://github.com/brillout/release-me/compare/v0.2.3...v0.2.4) (2024-04-22)


### Bug Fixes

* improve err msg ([09af76d](https://github.com/brillout/release-me/commit/09af76dcff05e7990b396c81a3bfbe517e426604))
* improve err msgs ([00523b6](https://github.com/brillout/release-me/commit/00523b687291a3f5e25418e4a657601fc14c42d4))
* make clean safe ([ad67e88](https://github.com/brillout/release-me/commit/ad67e88e5e1af450dd20756fdb6a392cf05d893c))



## [0.2.3](https://github.com/brillout/release-me/compare/v0.2.2...v0.2.3) (2024-04-22)


### Bug Fixes

* clean upon error or ctrl-c ([e1b84b5](https://github.com/brillout/release-me/commit/e1b84b54e7724f9ca05a3c65d3172d4f2fa8a31a))
* log analysis result ([9cc50ee](https://github.com/brillout/release-me/commit/9cc50ee8d3baf155a12ef5736aea9bf222afcb7d))
* show CHANGELOG.md content upon creating ([3bfb168](https://github.com/brillout/release-me/commit/3bfb1689e60d695a03fddcf01599a8e9b3ca76d1))
