# Changelog

## [0.16.0](https://github.com/snktibor/usageratio/compare/v0.15.0...v0.16.0) (2026-12-15)


### Features

* **status:** add the 5-hour window to the status payload ([#123](https://github.com/snktibor/usageratio/issues/123)) ([04b8d7f](https://github.com/snktibor/usageratio/commit/04b8d7f9d2bff668f0e854316af915ae24c05f82))


### Bug Fixes

* **macos:** trust the higher figure of one weekly window over an idle status line ([#119](https://github.com/snktibor/usageratio/issues/119)) ([5256d32](https://github.com/snktibor/usageratio/commit/5256d325667d9de168068e57ab5187fb57b066d5))

## [0.15.0](https://github.com/snktibor/usageratio/compare/v0.14.0...v0.15.0) (2026-11-28)


### Features

* **gdpr:** delete inactive accounts after 12 months, keep personal data out of logs, add incident runbook ([#102](https://github.com/snktibor/usageratio/issues/102)) ([eaf4cb2](https://github.com/snktibor/usageratio/commit/eaf4cb2823c0f73aee86d868bc9edfc7f6281a7e))
* **monitoring:** send server error alerts straight to Slack or Discord ([#105](https://github.com/snktibor/usageratio/issues/105)) ([593d21d](https://github.com/snktibor/usageratio/commit/593d21debb47df660dda0b011559590b50b5268f))


### Bug Fixes

* **account:** export the 5-hour readings and undo a failed single-user import ([#106](https://github.com/snktibor/usageratio/issues/106)) ([d78240e](https://github.com/snktibor/usageratio/commit/d78240ec9a61391750a57f70051908a734f6b46a))
* **auth:** keep a pin session logged out when its refresh races the logout ([#107](https://github.com/snktibor/usageratio/issues/107)) ([eb68f5d](https://github.com/snktibor/usageratio/commit/eb68f5d879c0bc18092fde4af3dd0058fec700d7))
* **authz:** gate workspace import on registration and revoke tokens a removed member rotated ([#110](https://github.com/snktibor/usageratio/issues/110)) ([9c198d5](https://github.com/snktibor/usageratio/commit/9c198d51a4df9ac3ca467e5d084e53cfa3d44f13))
* close the pre-release review findings in import, restore and error alerts ([#113](https://github.com/snktibor/usageratio/issues/113)) ([635e176](https://github.com/snktibor/usageratio/commit/635e1766ee7224ad7b14eb56de3560461750e6b5))


### Documentation

* add secret rotation, backup restore and tenant disable runbooks ([#108](https://github.com/snktibor/usageratio/issues/108)) ([6d58c55](https://github.com/snktibor/usageratio/commit/6d58c557da9302a1ca69a55f25d1c846083683b9))

## [0.14.0](https://github.com/snktibor/usageratio/compare/v0.13.0...v0.14.0) (2026-11-26)


### Features

* **account:** export all account data and scrub signup codes on deletion ([#95](https://github.com/snktibor/usageratio/issues/95)) ([c59670a](https://github.com/snktibor/usageratio/commit/c59670a400c8e037e8e17327fa087b3186f8bbd3))
* **account:** import an exported workspace back ([#96](https://github.com/snktibor/usageratio/issues/96)) ([b6ace6f](https://github.com/snktibor/usageratio/commit/b6ace6f263157825a8d7bd86d1da3fa8bc0be86f))
* **alerts:** block webhook SSRF with send-time IP pinning, and report Upstash limits ([#87](https://github.com/snktibor/usageratio/issues/87)) ([afc3f5a](https://github.com/snktibor/usageratio/commit/afc3f5a4ea793d7900a8fd3c4ff8f87c777d5b21))
* **audit:** record destructive group, provider, machine and restart actions ([#83](https://github.com/snktibor/usageratio/issues/83)) ([79ed2f1](https://github.com/snktibor/usageratio/commit/79ed2f1e75fa0eddc4216649c95fd5a7024bdb8d))
* **legal:** add a privacy notice and terms of use ([#93](https://github.com/snktibor/usageratio/issues/93)) ([d2a8126](https://github.com/snktibor/usageratio/commit/d2a812679a018de58e06b3a05a2bdb19deb859f5))
* **macos:** attach a prebuilt menu bar app to every release ([#100](https://github.com/snktibor/usageratio/issues/100)) ([b5aa1b0](https://github.com/snktibor/usageratio/commit/b5aa1b0b206230629245070f76815386c443687d))
* **quotas:** enforce per-workspace quotas with clear refusals ([#89](https://github.com/snktibor/usageratio/issues/89)) ([39c4cb7](https://github.com/snktibor/usageratio/commit/39c4cb7bf741a9195df9d6b4957cc1f9407a2450))
* **security:** rate limit per token, tenant, address and instance ([#88](https://github.com/snktibor/usageratio/issues/88)) ([e589ebd](https://github.com/snktibor/usageratio/commit/e589ebd6b9c337207c177540884a4712207ff24c))
* **settings:** archive groups and machines that no longer report ([#86](https://github.com/snktibor/usageratio/issues/86)) ([1ef065d](https://github.com/snktibor/usageratio/commit/1ef065d0942465e1a19b3cd4e04c5dd5a513234b))
* **settings:** restore or permanently delete from Recently deleted ([#85](https://github.com/snktibor/usageratio/issues/85)) ([be2e4b9](https://github.com/snktibor/usageratio/commit/be2e4b9a0300f06f434ecb79fed26ab216d1dc62))
* **settings:** type the name to force-delete a group or provider, and see what it deletes ([#82](https://github.com/snktibor/usageratio/issues/82)) ([e7b64f9](https://github.com/snktibor/usageratio/commit/e7b64f971ae2b519c47605ef5a6d2aea3fb2b716))
* single-device mode with the 5-hour window in the menu bar app and on the dashboard ([#97](https://github.com/snktibor/usageratio/issues/97)) ([3630d92](https://github.com/snktibor/usageratio/commit/3630d92bc119a266c343bdfda98818aaa04a909a))
* **trash:** keep force-deleted groups and providers for 30 days, restorable ([#84](https://github.com/snktibor/usageratio/issues/84)) ([6c6fee8](https://github.com/snktibor/usageratio/commit/6c6fee81ab9d96fa523e33fbfda2bdee5c6852d3))


### Bug Fixes

* **demo:** seed on first read instead of at server start ([#90](https://github.com/snktibor/usageratio/issues/90)) ([28e1204](https://github.com/snktibor/usageratio/commit/28e1204403df88e2258804a5ec88bb7546fdc913))
* **groups:** keep machines' mode and interval and the key's expiry on a group rename or merge ([#79](https://github.com/snktibor/usageratio/issues/79)) ([9053f20](https://github.com/snktibor/usageratio/commit/9053f203ee9b15a4ca4d877296ed4d0ced5b764a))
* **history:** archive the ended cycle before a delete, a group merge or a new restart ([#80](https://github.com/snktibor/usageratio/issues/80)) ([1e8dbbb](https://github.com/snktibor/usageratio/commit/1e8dbbb3eebad14ad2dc4ba6c627aa429b13c7bf))

## [0.13.0](https://github.com/snktibor/usageratio/compare/v0.12.1...v0.13.0) (2026-11-10)


### Features

* add the account page and the instance admin ([#63](https://github.com/snktibor/usageratio/issues/63)) ([477e0d7](https://github.com/snktibor/usageratio/commit/477e0d7513409485874e341961a4ca4d34fe1758))
* give every workspace its own tokens and retire the shared one there ([#66](https://github.com/snktibor/usageratio/issues/66)) ([cba7539](https://github.com/snktibor/usageratio/commit/cba7539286d44531f274a8c88cd7e997cc74c3fd))
* let several people share a workspace through invites ([#64](https://github.com/snktibor/usageratio/issues/64)) ([fe47157](https://github.com/snktibor/usageratio/commit/fe471575805abc96264135c69c166b42c4a42560))
* **macos:** read Claude limits from T3 Code's provider log ([#56](https://github.com/snktibor/usageratio/issues/56)) ([46ed7fc](https://github.com/snktibor/usageratio/commit/46ed7fccaa36bfd7efa46705a255c0139dd7e070))
* never read the alert webhook URL back in a shared workspace ([#65](https://github.com/snktibor/usageratio/issues/65)) ([98cac56](https://github.com/snktibor/usageratio/commit/98cac56bf5eaf632ddd38ceb1d8fa26d22665d91))
* put a fresh machine token in the setup package in multi-tenant mode ([#67](https://github.com/snktibor/usageratio/issues/67)) ([b670d4e](https://github.com/snktibor/usageratio/commit/b670d4e85ec5bd65dbdfd010d1d067cbd6d97b07))
* sign in with GitHub and give each user a workspace ([#62](https://github.com/snktibor/usageratio/issues/62)) ([cf12dea](https://github.com/snktibor/usageratio/commit/cf12dea991241faab976ebce35cfe77659ec5055))
* walk every tenant in housekeeping, index tokens by tenant, add migrate:tenant ([#61](https://github.com/snktibor/usageratio/issues/61)) ([346b021](https://github.com/snktibor/usageratio/commit/346b0217ee234caec29d9f6a1a21d16920b9f439))


### Bug Fixes

* point setup packages at NEXT_PUBLIC_SITE_URL when it is set ([#58](https://github.com/snktibor/usageratio/issues/58)) ([754e44b](https://github.com/snktibor/usageratio/commit/754e44b3fef92f9f8811b05a29c28ce17a662f02))


### Code Refactoring

* reach every tenant key through a tenant-bound store ([#60](https://github.com/snktibor/usageratio/issues/60)) ([7d1c1f8](https://github.com/snktibor/usageratio/commit/7d1c1f830ce28a7def049a2ac45e94e3b9d0cefb))


### Documentation

* design multi-tenant workspaces, GitHub sign-in and registration ([#59](https://github.com/snktibor/usageratio/issues/59)) ([23e278f](https://github.com/snktibor/usageratio/commit/23e278f41647e5f86a1fad3827a4672207e55be0))

## [0.12.1](https://github.com/snktibor/usageratio/compare/v0.12.0...v0.12.1) (2026-11-01)


### Bug Fixes

* hide machines that did not report in the current cycle ([#51](https://github.com/snktibor/usageratio/issues/51)) ([8cb7fe3](https://github.com/snktibor/usageratio/commit/8cb7fe31b2f7f16673d3c4ed404f37d6749857df))
* ignore a report that counted a provider from before its cycle ([#48](https://github.com/snktibor/usageratio/issues/48)) ([165898f](https://github.com/snktibor/usageratio/commit/165898ffc19d47d38b24100f4ec2ddf4318da9f0))
* keep provider resets on their instant across DST, and ignore stale running totals ([#46](https://github.com/snktibor/usageratio/issues/46)) ([b9a83a6](https://github.com/snktibor/usageratio/commit/b9a83a6f312e5517db6bb983c1f11189e229a28e))

## [0.12.0](https://github.com/snktibor/usageratio/compare/v0.11.0...v0.12.0) (2026-10-27)


### ⚠ BREAKING CHANGES

* relicense under PolyForm Noncommercial 1.0.0 ([#44](https://github.com/snktibor/usageratio/issues/44))

### chore

* relicense under PolyForm Noncommercial 1.0.0 ([#44](https://github.com/snktibor/usageratio/issues/44)) ([5603df6](https://github.com/snktibor/usageratio/commit/5603df6c625fd2b31ba72e10071c5c315e8dc210))

## [0.11.0](https://github.com/snktibor/usageratio/compare/v0.10.0...v0.11.0) (2026-10-25)


### Features

* all-time usage by group, kept past the cycle history ([#41](https://github.com/snktibor/usageratio/issues/41)) ([224274f](https://github.com/snktibor/usageratio/commit/224274fc7538aad64dd393b855297f98fe590d98))
* price every report, and show the cost only with the settings switch ([#36](https://github.com/snktibor/usageratio/issues/36)) ([77dbd20](https://github.com/snktibor/usageratio/commit/77dbd204f17b673ab8d8597b11a20f9bdf089dc1))
* usage resets (keep/restart), per-segment figures and past-cycle sums ([#38](https://github.com/snktibor/usageratio/issues/38)) ([689aa1d](https://github.com/snktibor/usageratio/commit/689aa1de56a144cbed48be0c3c02f14979f53bdf))


### Bug Fixes

* mark a reset with one yellow line, and keep the settings header in view ([#40](https://github.com/snktibor/usageratio/issues/40)) ([d1f96d8](https://github.com/snktibor/usageratio/commit/d1f96d815e2e467fcd585a42667283b36c91d290))

## [0.10.0](https://github.com/snktibor/usageratio/compare/v0.9.0...v0.10.0) (2026-10-20)


### Features

* add an optional cost, energy and water estimate ([#34](https://github.com/snktibor/usageratio/issues/34)) ([c68a255](https://github.com/snktibor/usageratio/commit/c68a25581917faff1c1ee468d340e4658338e9aa))


### Documentation

* **claude:** work on feature branches and squash-merge pull requests ([#30](https://github.com/snktibor/usageratio/issues/30)) ([e862ee7](https://github.com/snktibor/usageratio/commit/e862ee7999e8edc4f93dba316df1febe7b6682a2))

## [0.9.0](https://github.com/snktibor/usageratio/compare/v0.8.0...v0.9.0) (2026-10-16)


### Features

* show past cycles' group quota shares and a per-group history chart ([#28](https://github.com/snktibor/usageratio/issues/28)) ([66b362d](https://github.com/snktibor/usageratio/commit/66b362de5bbceb17b9e368ab62aae0b31cdbe34a))

## [0.8.0](https://github.com/snktibor/usageratio/compare/v0.7.0...v0.8.0) (2026-10-16)


### Features

* implement archived official percentage correction ([1b47ba5](https://github.com/snktibor/usageratio/commit/1b47ba5eb2d732f6850123375f3941ba3b56c10c))


### Bug Fixes

* keep the dashboard header within the screen on phones ([#27](https://github.com/snktibor/usageratio/issues/27)) ([b47ff30](https://github.com/snktibor/usageratio/commit/b47ff300236bd4df87c5d58f9538fca5f7bbbb0d))

## [0.7.0](https://github.com/snktibor/usageratio/compare/v0.6.0...v0.7.0) (2026-10-13)


### Features

* say how long the budget lasts at the current pace ([#23](https://github.com/snktibor/usageratio/issues/23)) ([dcd0510](https://github.com/snktibor/usageratio/commit/dcd0510a6583d33a8ae4a029165859dfbd8bdb23))

## [0.6.0](https://github.com/snktibor/usageratio/compare/v0.5.0...v0.6.0) (2026-10-09)


### Features

* group/machine selection and a compact card in the macOS menu bar app ([#12](https://github.com/snktibor/usageratio/issues/12)) ([33260b7](https://github.com/snktibor/usageratio/commit/33260b74dd1841a9f104a8aeeb347700ef232d72))
* **macos:** redesign the menu bar card ([#14](https://github.com/snktibor/usageratio/issues/14)) ([c342510](https://github.com/snktibor/usageratio/commit/c3425102d132dfa08de9224c697b50dcadc41776))
* **macos:** report the Mac's own token usage from the menu bar app ([#18](https://github.com/snktibor/usageratio/issues/18)) ([44154eb](https://github.com/snktibor/usageratio/commit/44154eb8d016721209f5e6f225d950a47f76bbfa))
* upload providers' own usage from the macOS app, with a reset per provider ([#16](https://github.com/snktibor/usageratio/issues/16)) ([48f1faa](https://github.com/snktibor/usageratio/commit/48f1faa5f4355b6dac4762729f416e99902b232f))

## [0.5.0](https://github.com/snktibor/usageratio/compare/v0.4.0...v0.5.0) (2026-10-07)


### Features

* macOS menu bar app with GET /api/status and read-only tokens ([#10](https://github.com/snktibor/usageratio/issues/10)) ([75603d9](https://github.com/snktibor/usageratio/commit/75603d92c8c33b7f67b6bed7b87404793bc49b7a))

## [0.4.0](https://github.com/snktibor/usageratio/compare/v0.3.0...v0.4.0) (2026-10-01)


### Features

* **cycle-history:** implement scrolling behavior for cycle list with max height ([aa73da1](https://github.com/snktibor/usageratio/commit/aa73da16923625135c2c1890ec8de459fd6283a9))

## [0.3.0](https://github.com/snktibor/usageratio/compare/v0.2.0...v0.3.0) (2026-09-30)


### Features

* **charts:** the zoom window, its sampling and its time axis ([0fa80fb](https://github.com/snktibor/usageratio/commit/0fa80fbb993409487bf914bad51b02a1bcea2a55))
* **charts:** zoom into the usage and model charts ([fd9643e](https://github.com/snktibor/usageratio/commit/fd9643e4e13becd1c55a4adad412b90bca31d6a8))
* **dashboard:** open a past cycle read-only from the previous cycles ([c9d67e5](https://github.com/snktibor/usageratio/commit/c9d67e5ac240750a790ca0410220a4dae1e38d90))
* **group-breakdown:** refactor to use GroupRows component for better readability ([111d10f](https://github.com/snktibor/usageratio/commit/111d10f2a75751f474b4b43840031a8392072bed))
* **group-machines:** implement group machines chart and breakdown functionality ([111d10f](https://github.com/snktibor/usageratio/commit/111d10f2a75751f474b4b43840031a8392072bed))
* **history:** work out which past cycles can be opened, and how ([55e2735](https://github.com/snktibor/usageratio/commit/55e27354d3281828391a8f84a273d7d074f803b6))
* **settings:** move the settings dialog to its own page ([a674710](https://github.com/snktibor/usageratio/commit/a674710a2d3078b4124095caeede21b8ec057e4f))


### Bug Fixes

* **dashboard:** drop the cycle picker above the dashboard ([2f456c3](https://github.com/snktibor/usageratio/commit/2f456c348b22053ae8806675c4164bdaf6c84bc8))
* **i18n:** update translations for group machines description and aria labels ([111d10f](https://github.com/snktibor/usageratio/commit/111d10f2a75751f474b4b43840031a8392072bed))
* **settings:** ask for the PIN inside the machine merge dialog ([e32944b](https://github.com/snktibor/usageratio/commit/e32944b02c8f6530c765fb4d1bf88e0c026198aa))

## [0.2.0](https://github.com/snktibor/usageratio/compare/v0.1.0...v0.2.0) (2026-09-29)


### Features

* add CI workflow for automated testing and build process ([c0ae45e](https://github.com/snktibor/usageratio/commit/c0ae45e05de876d47ab627cc80a448b0683fbbaf))
* add German language support and update routing and middleware configurations ([4682bb6](https://github.com/snktibor/usageratio/commit/4682bb684e4e630e27d4bd15f8206e995fc7af33))
* add GitHub credit link to dashboard and update installation instructions in multiple languages ([1067eca](https://github.com/snktibor/usageratio/commit/1067ecae8e0cb976c1acee8604a7204e3e0cdfb5))
* add license section to README and specify Node.js engine version in package files ([fe2490e](https://github.com/snktibor/usageratio/commit/fe2490ea2cefbd3edf408a2df3a12ecb9eed7ac3))
* add manual and automatic usage reporting scripts for Bash and PowerShell ([950f392](https://github.com/snktibor/usageratio/commit/950f3929c84a4ea1c20c6920bfc5e1b0f1a82959))
* **alerts:** threshold webhook alerts for the settings panel ([1e2ba93](https://github.com/snktibor/usageratio/commit/1e2ba93b82a4902661e0080b993857b667e932ae))
* **api-token:** copy the API token on the setup page, stored with AES-256-GCM ([bcee9b8](https://github.com/snktibor/usageratio/commit/bcee9b8517fc1fdf23134d4c7541409add29eff6))
* **auth:** passphrase PINs, no global lockout DoS, rolling sessions, sudo for the token reveal ([e37f1c9](https://github.com/snktibor/usageratio/commit/e37f1c91b97b44ca6c8f47f93747bbc0d6f8aa84))
* **brand:** add apple touch icon, social preview, and render script ([a87d3e9](https://github.com/snktibor/usageratio/commit/a87d3e94bcd78182d894ffa0d4d35e15343ff62d))
* **brand:** add logo and mark SVGs for README and avatars ([2ddd42d](https://github.com/snktibor/usageratio/commit/2ddd42df08c24a215db8001879f478f6185438aa))
* **brand:** render Open Graph and Twitter card images per locale ([10295b3](https://github.com/snktibor/usageratio/commit/10295b3b51493f2c811b14bf35338721e6b55ae4))
* **clients:** --tokens takes provider=count; raise the ink-3 contrast to AA ([b4eaa04](https://github.com/snktibor/usageratio/commit/b4eaa0482f0a5dc99fe577353039505c08d1001f))
* **clients:** jitter automatic reports so machines don't all report at :00 ([7aa4d16](https://github.com/snktibor/usageratio/commit/7aa4d16badc04b05cd979bfb3440f62793091058))
* **clients:** manual machines are no longer marked "late" ([369a297](https://github.com/snktibor/usageratio/commit/369a29734de1e96836d1222c135b40cc658684b2))
* **clients:** pin ccusage to a fixed version, prefer it over npx on Windows ([33ab442](https://github.com/snktibor/usageratio/commit/33ab442ad273b9f30a5ada0a4a12a89a913e394c))
* **cost:** add opt-in API-list-price cost estimate ([6242588](https://github.com/snktibor/usageratio/commit/6242588676f79937cfac787e8702b8d9383fce8e))
* **dashboard:** chart each sub-limit next to the groups, in a fainter shade ([3e1d7d6](https://github.com/snktibor/usageratio/commit/3e1d7d64d1ae48d787df62d86a5b6652745caa10))
* **dashboard:** chart usage over the cycle, by group and by model ([d7c3c30](https://github.com/snktibor/usageratio/commit/d7c3c30e7d53a4f9ebac893c81e8941aaf6e12e5))
* **dashboard:** locale-aware widgets, save-status feedback, and SSR-stable provider selection ([4cb1d8b](https://github.com/snktibor/usageratio/commit/4cb1d8b0543462b42407a39b0c7f675a3da17ba7))
* **dashboard:** sub-limits inside an AI account, such as Claude's Fable ([04f29a0](https://github.com/snktibor/usageratio/commit/04f29a0d572fb0756eac183f8dd53674bc7d13ef))
* **demo:** pre-archive a handful of plausible past cycles ([338ce26](https://github.com/snktibor/usageratio/commit/338ce260e8a3e473a1c4a5fa4bce1d80e9641f3b))
* **deploy:** add Docker self-hosting stack ([b04b9d9](https://github.com/snktibor/usageratio/commit/b04b9d97c5d234c60e51e7136b0106b38d5e79e6))
* enhance machine management with merging and group handling ([e4c257b](https://github.com/snktibor/usageratio/commit/e4c257bcbf2f01da35beeea501b67f8f23917a01))
* enhance README with deployment button and additional badges ([b5399c5](https://github.com/snktibor/usageratio/commit/b5399c5fb1d72677092a7a75e8b83950059d10f2))
* enhance setup API with locale-aware redirection and improve token settings UI ([444022d](https://github.com/snktibor/usageratio/commit/444022deba47dc2d40b3cbc9e3b4f97295358596))
* **history:** archive cycle summaries and add a usage export endpoint ([b90f159](https://github.com/snktibor/usageratio/commit/b90f159597d8feff0baf7dd4c6aefa7f537b09de))
* **history:** archive finished cycles from the daily housekeeping run too ([2e75828](https://github.com/snktibor/usageratio/commit/2e75828713efddcaa1f9569c73b18d08f6ef5540))
* **housekeeping:** prune stale index and audit entries on a schedule ([6278bd7](https://github.com/snktibor/usageratio/commit/6278bd71a3ad6b61b2cc9e79c347b41e0b24cf7d))
* **i18n:** add LanguageSwitcher component and integrate into settings dialog ([e298869](https://github.com/snktibor/usageratio/commit/e298869eff1791789494f59efaed95a935f11021))
* **i18n:** add multi-language support with Hungarian and English translations ([7d986a1](https://github.com/snktibor/usageratio/commit/7d986a107ecdbc1968eaa0450afc18ee58ff6278))
* **i18n:** implement multi-language support for settings and token components ([867628b](https://github.com/snktibor/usageratio/commit/867628b8e3f21ae0d95257af557797458c41974e))
* **i18n:** settings dialog texts in all three languages ([9fb6f86](https://github.com/snktibor/usageratio/commit/9fb6f86116db3238f658da1c6c8a1e8e3e560908))
* **i18n:** update Hungarian translations for dashboard and settings components ([f513372](https://github.com/snktibor/usageratio/commit/f513372320dfafdd173ee0cafdaa73f15c9b749d))
* implement clipboard functionality for copying API tokens and text ([f7519d8](https://github.com/snktibor/usageratio/commit/f7519d856198743f424d7da61d98a03d1c0571d3))
* implement dynamic locale handling and add locale generation script ([31f8da9](https://github.com/snktibor/usageratio/commit/31f8da936bda4b73bea48c9ab6c4cbaee04a1948))
* implement sub-limit mismatch detection and add related tests ([d7676c7](https://github.com/snktibor/usageratio/commit/d7676c726b8a1b9c8eb204b51716404b96f34c33))
* in-memory store, demo mode, request context, structured logs and API helpers ([dc9fcfa](https://github.com/snktibor/usageratio/commit/dc9fcfa018695e8cd0cb5e3f1803cb50b911b84e))
* initialize project with Next.js, TypeScript, and Vitest ([5f3aa17](https://github.com/snktibor/usageratio/commit/5f3aa17b8e569f1e0b4a705c5ea7d485db5bd76d))
* **manage:** rename/delete/merge machines, groups and providers ([e084d39](https://github.com/snktibor/usageratio/commit/e084d39db788cfe891fb409ba325276b9326bc1b))
* **migrate:** add a one-off script for the legacy DeepSeek-only keys ([eea335c](https://github.com/snktibor/usageratio/commit/eea335cb046fe33a1fa77c70af40d0ab0fe08b07))
* **observability:** add a webhook error reporter ([63b7185](https://github.com/snktibor/usageratio/commit/63b7185b8161d70df0293d1dda7ccc3ee8ac327e))
* **official-usage:** store the ground-truth field in Redis, not localStorage ([d7d48b0](https://github.com/snktibor/usageratio/commit/d7d48b042adb5ef07d6b460e69506e850af2db41))
* refactor usage reporting to support multiple providers ([0e1a52c](https://github.com/snktibor/usageratio/commit/0e1a52c443018562179e6589a50dcc21fc980d8a))
* **routing:** English default locale, typed error/not-found/loading pages, PIN error codes ([6392925](https://github.com/snktibor/usageratio/commit/6392925f64193eb88431c209553807d3778bedf3))
* **security:** nonce-based CSP, hardened headers, and a violation-report endpoint ([8f7f22e](https://github.com/snktibor/usageratio/commit/8f7f22e5b380d36c2679e23eafe6cd370c265583))
* **settings:** add showRemaining option to control token visibility in dashboard ([2a8c480](https://github.com/snktibor/usageratio/commit/2a8c48030b2ac585bd42d898842ace348960c804))
* **settings:** choose which AI accounts show, and which groups count for each ([4641304](https://github.com/snktibor/usageratio/commit/4641304421ae1993535dd3595afda2b2294e7270))
* **settings:** make the token limits optional and off by default ([0f75356](https://github.com/snktibor/usageratio/commit/0f7535623920a10cd2a1607e7de983b2e6264a62))
* **settings:** the reset weekday list and month days follow the viewer's locale ([6ed088f](https://github.com/snktibor/usageratio/commit/6ed088f151f68077f703c166bb116a7006c4956c))
* **settings:** time zone becomes a per-deployment setting ([fe4b446](https://github.com/snktibor/usageratio/commit/fe4b446c0ad5cb86e5c4853f8edaa393d10bf9ba))
* **settings:** time zone picker on the settings panel ([8a75dd7](https://github.com/snktibor/usageratio/commit/8a75dd74d8c35a0dbb62bc025d1412e96a3768b8))
* **setup:** add a client setup page with ZIP packages and installers ([013bc47](https://github.com/snktibor/usageratio/commit/013bc475fd9663791047fbc0800cf55565e6a03f))
* **setup:** add functionality to save and restore setup preferences using cookies ([cb81f56](https://github.com/snktibor/usageratio/commit/cb81f56183276302f9aca217218ef3efe41a1530))
* **setup:** add Linux installer and update setup logic for cross-platform compatibility ([1f749fc](https://github.com/snktibor/usageratio/commit/1f749fc0242fd2a487144ea30189dc86152b97d5))
* **setup:** add route handling for installation methods and update setup preferences ([c27754d](https://github.com/snktibor/usageratio/commit/c27754d6276818cde2184b8f6b80dc7fda3ee9c6))
* **setup:** enhance setup documentation for Vercel and manual configuration ([5142144](https://github.com/snktibor/usageratio/commit/51421446ced06f46ebdc26030b950b97a2cbb471))
* **setup:** improve text clarity and consistency in setup instructions ([2d9af73](https://github.com/snktibor/usageratio/commit/2d9af73d4c9d145e5677c9215d9652a0b6a4ceea))
* **setup:** refine Hungarian text for clarity in setup instructions ([cd62e73](https://github.com/snktibor/usageratio/commit/cd62e73f200e8ebf0d07e8f873d971d70ae529a5))
* **setup:** replace section with details for improved accessibility and user interaction ([ab69ec2](https://github.com/snktibor/usageratio/commit/ab69ec2000eb13157bacc33b243a5ce51dc89c0b))
* **setup:** translate the setup page and split setup-view into components/setup/** ([2a93289](https://github.com/snktibor/usageratio/commit/2a9328918696b1bd217072c6ccdc32c7330a53aa))
* **tests:** enhance cycle tests with monthly budget scenarios and edge cases ([241067e](https://github.com/snktibor/usageratio/commit/241067e88b33a367d455c8472da335a090e44ac0))
* **tests:** update dashboard tests to reflect new color handling and group logic ([241067e](https://github.com/snktibor/usageratio/commit/241067e88b33a367d455c8472da335a090e44ac0))
* **tokens:** add revocable per-machine API tokens ([8776d02](https://github.com/snktibor/usageratio/commit/8776d02bc786a8c25b938edafa779763fedee768))
* typed messages and message keys instead of Hungarian text in lib/api-token.ts ([b6e79d2](https://github.com/snktibor/usageratio/commit/b6e79d2f3a5bd4108950c8afad92b6e503342ea8))
* **usage:** backfill the charts from each report's split by day ([8277615](https://github.com/snktibor/usageratio/commit/827761556443c06acb4c0f56889a0ea64259338d))
* **usage:** ingest rate limits and registry caps ([906b6e7](https://github.com/snktibor/usageratio/commit/906b6e79aa786bab95fe2b8a78d1d0d3ba283b27))
* **usage:** split Claude Code's usage by clock hour ([02a9a45](https://github.com/snktibor/usageratio/commit/02a9a45291d4d21bab9c98729ddbc79b96eca05f))
* **validation:** export parseId function for improved ID parsing ([241067e](https://github.com/snktibor/usageratio/commit/241067e88b33a367d455c8472da335a090e44ac0))
* **vault:** rotate TOKEN_ENCRYPTION_KEY and stop keeping raw audit IPs ([df227f5](https://github.com/snktibor/usageratio/commit/df227f5479d05aca4096b0cae53ad418cf22c24d))


### Bug Fixes

* **api:** unhandled route errors reach the error webhook; the setup ZIP locale reads the request's own cookie ([3365e63](https://github.com/snktibor/usageratio/commit/3365e63702f8eaad2e21b6fc4ceed6aee1c0f1b2))
* **audit-dialog:** add overscroll containment to audit dialog ([e19dec4](https://github.com/snktibor/usageratio/commit/e19dec43edd00b14cb5e94080e10fb6670f47804))
* **clients:** keep Windows PowerShell 5.1 reading ccusage through npm notices ([1071994](https://github.com/snktibor/usageratio/commit/1071994cb3a4879b032700e363257c34a19b9c68))
* **clients:** shellcheck and PSScriptAnalyzer clean, so the new CI starts green ([56b4f11](https://github.com/snktibor/usageratio/commit/56b4f116bda16b08acd53da0780265c65a1c483e))
* **dashboard:** an empty state instead of a crash when no provider is known yet ([fdaabbf](https://github.com/snktibor/usageratio/commit/fdaabbfdc7640a3e6e17cedf8774ffc016570f6c))
* **dashboard:** bring back the made-by credit in the footer ([f4adc74](https://github.com/snktibor/usageratio/commit/f4adc74900a2c94571d728b80706c685fcee4faa))
* **i18n:** period texts as ICU selects, a separated sub-limit status line, demo opens on Claude ([d28dcd3](https://github.com/snktibor/usageratio/commit/d28dcd3ab95eaa0c65cff0cf3216d465aa3c93f4))
* **log:** keep the logger free of server-only imports ([7825597](https://github.com/snktibor/usageratio/commit/7825597920afebddbf940798dbfa5624cecd4287))
* **settings-dialog:** add overscroll containment to settings dialog ([0ddbf7e](https://github.com/snktibor/usageratio/commit/0ddbf7e16ec25ac45d11cabd24174fa190a3d93f))
* **settings:** call providers providers, and move deleting one to a danger zone at the bottom ([1231df5](https://github.com/snktibor/usageratio/commit/1231df5a77dabc233b82c15aa568979fb608d279))
* **settings:** explain per-machine tokens and pick the machine from the known ones ([62789ee](https://github.com/snktibor/usageratio/commit/62789ee31781ee0138282d46815354cafcd2e40f))
* **settings:** keep the token machine picker in step with the machine list ([c2b5699](https://github.com/snktibor/usageratio/commit/c2b5699eeb727bd44cddfaa269cb2b9c5797ba95))
* **settings:** list each machine once, and rename or delete it for every provider ([27ba1ce](https://github.com/snktibor/usageratio/commit/27ba1ce6cbb32767d9dd3020f7efcdaf7a03393e))
* **settings:** searchable time zone field that refuses unknown zones ([65e79c5](https://github.com/snktibor/usageratio/commit/65e79c5b95496bd545a5a081a04a7131ee3155dc))
* **settings:** stop the PIN prompt from submitting natively inside the settings form ([91ad300](https://github.com/snktibor/usageratio/commit/91ad3001fdba80e9b0f8f21be53d87e3db115809))
* **settings:** type alert thresholds into a list instead of preset chips, up to 20 ([0434541](https://github.com/snktibor/usageratio/commit/0434541a4ee5c8f18fc078741a04fce1589ee9f9))
* **settings:** widen the settings dialog to 48rem ([90d420f](https://github.com/snktibor/usageratio/commit/90d420f6c0b1582e5c5fcd2c3051bb33c37efa71))
* **setup:** let the PIN submit finish the token and one-shot command copy ([9d6b0f1](https://github.com/snktibor/usageratio/commit/9d6b0f19c4341b5f05a5a7986dc93e06bae6f646))
* **setup:** remember the cost-estimate opt-in in the setup prefs cookie ([de03728](https://github.com/snktibor/usageratio/commit/de03728db56224472763eb56da30168814eceed0))
* the provider choice survives a reload, and missing pages answer 404 ([681325c](https://github.com/snktibor/usageratio/commit/681325ce383a068123d0e308960ea8ba31f72b42))
* update cookie path in writeSetupPrefs function for broader accessibility ([c2605fd](https://github.com/snktibor/usageratio/commit/c2605fd9c56602f3836a2d56df3d1fd51213a2d2))
* **usage-summary:** ensure highest running total is retained in snapshot mode ([9cd96dc](https://github.com/snktibor/usageratio/commit/9cd96dc5f1f1139505aadc08e16fe900440ddf64))
* **usage:** drop the phantom DeepSeek default, accept heartbeats ([75bb4bf](https://github.com/snktibor/usageratio/commit/75bb4bfbb8b78a5668fb4f9a6fd490ae0de06c00))
* **vercel:** set the Next.js framework preset in vercel.json ([69c9754](https://github.com/snktibor/usageratio/commit/69c975400d0d6ac9a1adddb98fd100bba7a713d0))


### Code Refactoring

* **api:** route cookies without next/headers, migrate JSON routes to shared helpers ([4fd2b74](https://github.com/snktibor/usageratio/commit/4fd2b74528d489a6b85a290033bc3f5b57b7f186))
* **clients:** merge the macOS and Linux installers into one script ([c50ee98](https://github.com/snktibor/usageratio/commit/c50ee9866f7f8d4297e717885e86d8d2bf047343))
* **clients:** replace the provider if-chain with an ordered registry ([81a24a6](https://github.com/snktibor/usageratio/commit/81a24a6ba47ec97c5538b8144c880f97742d9853))
* **redis:** move the key layout into lib/redis-keys.ts ([9839d60](https://github.com/snktibor/usageratio/commit/9839d605d053056b407afd2bc700ecbc83ebcbb7))
* **settings:** split the settings dialog into sections ([d5c7196](https://github.com/snktibor/usageratio/commit/d5c7196ae7cc56c61d4c6a3cc636a23d0c52c2b7))


### Documentation

* add contributor guide, code of conduct and security policy ([3aa43df](https://github.com/snktibor/usageratio/commit/3aa43df98ad42509fe52b627cf2deb8280e2f210))
* add self-hosting guide ([ddd9d6b](https://github.com/snktibor/usageratio/commit/ddd9d6b724828365a737f7a632377f779896f3f6))
* **agents:** document project conventions for AI coding agents ([26ab4cd](https://github.com/snktibor/usageratio/commit/26ab4cdcd4ddea45ad75a355ef0f822c3f7555ee))
* **api:** note that demo mode blocks the housekeeping cron before the secret check ([91a614d](https://github.com/snktibor/usageratio/commit/91a614dbd9b2435abf768f5d64e22b83e0e3a3b5))
* **assets:** add generated README screenshots ([fb0e285](https://github.com/snktibor/usageratio/commit/fb0e2851d74c0c1876c6dadd4ab4fdc2bf985c7b))
* **assets:** regenerate the screenshots and the social preview from the final UI ([eb76ee2](https://github.com/snktibor/usageratio/commit/eb76ee22626082e46e0359806774e62dc0269e5e))
* correct facts found in review of the rewritten docs ([2c66069](https://github.com/snktibor/usageratio/commit/2c66069ee76f10bba1f0d090f12c427c222a616b))
* describe history archiving from the daily housekeeping run ([8876109](https://github.com/snktibor/usageratio/commit/8876109accc7f5bc2aa8cad2d0de241b81730b31))
* **readme:** record the Cloudflare DNS record and how Deployment Protection behaves ([fe1fd25](https://github.com/snktibor/usageratio/commit/fe1fd25dec1d68845c6613e39bea39732acf6239))
* **readme:** rewrite as the project's open-source showcase ([736f2ad](https://github.com/snktibor/usageratio/commit/736f2adabe878155b739dc27812dd64e8f567b1d))
* rewrite docs/ as accurate, topic-based pages ([da613e0](https://github.com/snktibor/usageratio/commit/da613e094621484598297b1d18732065aa150ad2))
