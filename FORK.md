# The Paroxity Code fork

This fork is an upstream T3 Code release plus Jujutsu (jj) support and a Tangled integration. It has its own release channel, and its servers and desktop apps update only from `Paroxity/ParoxityCode`.

## What the fork carries

`paroxity/stable` is an upstream release tag on `pingdotgg/t3code` with the fork's commits on top. It takes each new upstream base as a merge, so its history only moves forward and branches cut from it stay valid. The base is the latest stable tag (`vX.Y.Z`) unless the owner wants a feature that only a nightly has; then it is that nightly (`vX.Y.Z-nightly.DATE.N`), until a stable release catches up. List the fork's commits with:

```sh
git log --oneline --no-merges $(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude 'v*.*.1[0-9][0-9][0-9][0-9]' --exclude '*-preview.*' paroxity/stable)..paroxity/stable
```

The fork's commits fall into four parts:

- **jj support.** It is a port of the community jj stack, upstream PRs #20749 to #20756, which upstream closed unmerged for lack of maintainer approval.
  - Colocated jj repos (`.jj` next to `.git`) use jj for checkpoints, diffs, status, workspaces, commit, push, and pull requests.
  - jj needs version 0.46.0 or newer on the server's `PATH`. When jj is missing, broken, or too old, the repo falls back to git and shows a notice.
- **Tangled.** [Tangled](https://tangled.org), the AT Protocol git forge, is a source control host like GitHub. See the Tangled section of `docs/user/source-control.md`.
  - The code is `packages/source-control-tangled`. It reads `api.tangled.org` with a viewer token for private access and writes through the knot with service-auth tokens. Private declarations belong in Pocket, never on the owner's public PDS.
  - Sign-in is atproto OAuth as a public client (PKCE, PAR and DPoP-bound tokens, no client secret) through a relay Worker at `tangled-oauth.code.paroxity.net` (`infra/tangled-oauth`). The relay serves the client metadata and holds each sign-in's callback: the server files the sign-in's `state` first and gets a poll token back, and only that token collects the callback. Deploy it with `pnpm exec alchemy deploy --stage prod` from `infra/tangled-oauth`. `T3CODE_TANGLED_OAUTH_RELAY_URL` points a server at another relay.
  - PDSes cap a public client's sessions at about two weeks, so the Tangled sign-in lapses that often. Sessions the old confidential client saved read as signed out after an upgrade, so each server signs in again once.
  - Pull requests have rounds. Pushing a branch with an open Tangled pull request submits a new round, and the review picker shows each round and what changed since an earlier one. The rounds picker works with any host that reports rounds.
- **Blood highlighting.** `@pierre/highlights` has no lexer for [Blood](https://blood-lang.org), so the fork has one: `apps/mobile/modules/t3-highlights/cpp/blood_lexer.h`, compiled into the mobile apps and, as WebAssembly, registered on web.
  - Web needs `@pierre/highlights` 0.7.0 and the custom lexer hunks in the `@pierre/diffs` patch, which backport `registerCustomLanguage(…, "highlights")`. When upstream moves to `@pierre/diffs` 1.7.3 or newer, drop those hunks and the `@pierre/diffs>@pierre/highlights` override.
- **Release plumbing.**
  - `CLI_RELEASE_REPOSITORY` points at this fork.
  - `.github/workflows/fork-release.yml` builds releases.
  - `scripts/fork-release-version.ts` numbers them.
  - `scripts/fork-testflight.sh` builds the iOS app and uploads it to TestFlight.

The fork also ships its own iOS app through TestFlight; see [Mobile app](#mobile-app). The App Store app still works against a fork server. It shows Git wording for jj repos, and it has no Tangled sign-in, round picker or Resubmit action; sign in to Tangled from web or desktop, and the server keeps the session for every client.

## Working in the fork

These trip up agents that follow upstream's habits:

- **Base branch.** Open PRs against `paroxity/stable` on `Paroxity/ParoxityCode`. In T3 worktrees that repository is the `origin` remote; the update steps below call it `fork`. Never open PRs on `pingdotgg/t3code`.
- **CI.** `ci.yml` runs on GitHub-hosted runners (`ubuntu-24.04` / `macos-latest`) rather than upstream's Blacksmith runners, and upstream-only preview, triage, and release workflows are disabled on `Paroxity/ParoxityCode`. `vp run check:changed` resolves the remote default branch (`origin/paroxity/stable`) automatically.
- **Upstream-only workflows.** The `Mobile EAS *` workflows and `release.yml` are disabled here and gated on `pingdotgg/t3code`. EAS builds go to upstream's Expo project and Apple team, so don't use `eas build` or `eas submit` for the fork.
- **Tools off `PATH`.** Agent shells may not load a login profile. `vp` lives in `~/.vite-plus/bin`. This Mac has no CocoaPods or Homebrew, so run anything that needs `pod`, such as `vp run mobile:install` after a native change, inside `nix shell nixpkgs#cocoapods -c …`.

## Product name

Release builds call the app Paroxity Code. The source keeps upstream's "T3 Code", so upstream merges don't touch it; `fork-release.yml` and `fork-testflight.sh` set `T3CODE_PRODUCT_NAME`, and dev builds and tests keep upstream's name.

- **Text.** `scripts/lib/product-name.ts` rewrites the name while the web, desktop main and server bundles are built, translation catalogs included. GT finds each translation by a hash of the English source, so the plugin also makes GT's `hashSource` hash the upstream name; without that, every string naming the app would lose its translations. The web and desktop main builds fail if that hook disappears after a GT upgrade.
- **What keeps "T3 Code".** `KEEP_UPSTREAM_NAME` in the same file lists the strings that must not change: markers that earlier builds wrote to disk, legacy profile names, the Electron app name that keys the Keychain item for saved cookies and secrets, and names other services know (Codex's originator, the peer-link prefix, upstream's GitHub app, the commit author on stacked PRs). The build fails if one of them moves, so check the new spot after an upstream merge.
- **Logo.** `T3Wordmark` draws a black hole instead of "T3" when `VITE_FORK_PRODUCT_NAME` is set, and the sidebar and standalone pages show "Paroxity" as text. Every channel's desktop, web and iOS icons come from `assets/paroxity` (the `paroxity` brand in `scripts/lib/brand-assets.ts`). Leave upstream's `assets/nightly` and `assets/prod` untouched so upstream merges take its artwork changes cleanly.
- **App bundle.** Packaging names the bundle `Paroxity Code (Beta).app`, which is what the Dock and menu bar show. Electron's app name comes from the staged `package.json` and `app.setName`, never the bundle, so saved secrets survive the rename. An auto-update keeps the old file name in `/Applications`, so an updated Mac keeps "T3 Code (Beta)" in the Dock until the app is reinstalled from the DMG or renamed.
- **Not renamed:** the release asset file names, the `t3` command, and the Linux desktop files and GNOME extension.

## T3 Connect

Fork builds use upstream's production relay (`relay.t3.codes`) and Clerk app, so a fork machine links to the same T3 Connect account as upstream machines. `fork-release.yml` holds the four public values upstream bakes into its builds. Upstream can rotate them; if linking breaks after an upstream release, read them from that release's `t3` binary (`buildTimeRelayUrl`, `buildTimeClerkPublishableKey`, `buildTimeClerkCliOAuthClientId`, and the `clerkJwtTemplate` in its client bundle). Builds made before this change have Connect turned off and need a reinstall. Relay tracing stays off in fork builds.

## Known limits of jj support

- A stale workspace is reported, not repaired. If you rewrite a thread's change from another workspace, T3 shows "workspace is stale". Run `jj workspace update-stale` in that workspace yourself.
- Push rewrites a published bookmark only with newer versions of its own changes, after an amend, squash, describe or rebase under it; the button then reads "Push rewrite". It refuses when the remote holds anything else, such as someone else's commits or a change dropped from the stack, or when the remote moved since jj last fetched. To overwrite on purpose, run `jj git push` from a terminal.
- T3's status refresh snapshots the working copy. If a refresh lands while a `jj commit` or `jj describe` runs, that command can fail with "Concurrent checkout". The result is a divergent change; files on disk stay intact.

## Version numbers

A fork build of upstream `X.Y.P`, respin `N`, is `X.Y.(10000 + 100·P + N)`. For example, upstream 0.1.6 respin 1 is `0.1.10601`. On a nightly base, `P` is the newest stable tag in the branch's history, so a build on a 0.1.8 nightly is numbered as a 0.1.7 respin.

Fork versions sort above every upstream release on the same minor version. Clients therefore never offer an upstream release as an update. To return a machine to upstream, run `t3 update --allow-downgrade`.

## Cut a release

1. Run a draft build:
   ```sh
   gh workflow run fork-release.yml --repo Paroxity/ParoxityCode --ref paroxity/stable
   ```
2. Check the run's **Verify macOS signature** summary. It must show `Gatekeeper: Notarized Developer ID` and no problems. A publish run fails on any problem.
3. Publish it:
   ```sh
   gh workflow run fork-release.yml --repo Paroxity/ParoxityCode --ref paroxity/stable -f publish=true
   ```

The macOS jobs run on Blacksmith (`blacksmith-6vcpu-macos-26`), because GitHub's hosted macOS arm64 runners can queue for a long time. The Blacksmith GitHub App must stay installed on the Paroxity org. These builds cover the CLI and desktop app only. Ship the iOS app separately; see [Mobile app](#mobile-app).

After a release is published, **Update everything** in a fork client moves the fleet. `t3 update` on a server also installs it. Desktop apps update themselves.

## Mobile app

The fork's iOS app is signed by Kaeden's team (`28AUT7GBK3`) as `com.kaedenmurphy.t3code`, named `Paroxity Code` via `T3CODE_PRODUCT_NAME`, and distributed through TestFlight. The app config uses that team, bundle ID, and product name only when `T3CODE_IOS_TEAM_ID`, `T3CODE_IOS_BUNDLE_ID`, and `T3CODE_PRODUCT_NAME` are set. Without them, dev and preview builds keep upstream's identifiers, so don't put any of those variables in `.env` or `.env.local`.

To ship a TestFlight build, merge to `paroxity/stable`, then run this from a clean checkout of it on the Mac:

```sh
scripts/fork-testflight.sh
```

It sets the signing, product name, and T3 Connect values, runs a clean prebuild with CocoaPods from Nix, archives with automatic signing through the Apple account signed into Xcode, and uploads with a timestamp build number. It takes about 10 minutes, and Apple then needs 5 to 30 minutes to process the build. It prints its log path; on failure it shows the last errors.

- The first archive after a new Swift package can stop at "Resolving packages" with no CPU use. SwiftPM is waiting on a macOS keychain prompt for github.com credentials. Click **Always Allow** on the Mac.
- There's no Android release for the fork.
- The fork publishes no OTA updates, so JS changes reach phones only through a new TestFlight build.

## macOS signing

The workflow signs the Mac app and the macOS CLI with the Developer ID Application identity in the `CSC_LINK` and `CSC_KEY_PASSWORD` repository secrets. It notarizes both with the App Store Connect API key in `APPLE_API_KEY`, `APPLE_API_KEY_ID`, and `APPLE_API_ISSUER`.

The app carries no passkey entitlements, because Apple grants those only to T3's own team. Passkeys in the in-app browser therefore don't work in the fork.

macOS installs an update only when it satisfies the running app's designated requirement. For Developer ID that requirement is the team, so a renewed certificate from the same team is fine. Moving to another team means one manual reinstall on every Mac.

## Move a machine onto the fork

Do this once per machine. After that, updates come from the fork.

- **Linux or macOS background service:**
  ```sh
  T3CODE_RELEASE_BASE_URL=https://github.com/Paroxity/ParoxityCode/releases/download t3 update <fork-version>
  ```
- **Mac desktop app:**
  1. Quit T3 Code.
  2. Download the `.dmg` from the release and drag the app into **Applications**, replacing `T3 Code (Beta).app`.
  3. On first launch, macOS may ask to let T3 Code use its "Safe Storage" keychain item, because the app's signer changed. Enter your password and choose **Always Allow**.

  Threads and settings in `~/.t3` carry over.

## Merge a new upstream release

An agent can run these steps unattended. Every gate must pass before anything ships. Never rebase, amend or force-push `paroxity/stable`: contributors branch from it. Fixes found along the way are new commits on the merge branch.

1. Find the target. The newest stable is `gh release view --repo pingdotgg/t3code --json tagName -q .tagName`. For a nightly, take the newest `v*-nightly.*` tag that contains the wanted commits (`git merge-base --is-ancestor <commit> <tag>`). Call it `NEW`.
2. Find the current base: `OLD=$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude 'v*.*.1[0-9][0-9][0-9][0-9]' --exclude '*-preview.*' fork/paroxity/stable)`. If `NEW` equals `OLD`, stop.
3. Create a worktree next to the others. Base a branch `paroxity/stable-$NEW` on `fork/paroxity/stable`, then run `git merge --no-ff $NEW`.
4. Resolve each conflict so both upstream's change and the fork's intent survive. Never revert upstream work to make a hunk apply. Upstream code that conflicts with nothing can still break the fork, so the gates below run on the merge result.
5. Find git calls that upstream added between `OLD` and `NEW` in `apps/server/src`, and route them by VCS kind. Record any you leave for later.
6. Run the gates. All must pass:
   - `vp run check:changed $NEW`
   - `vp test run apps/server/src/jj apps/server/src/vcs apps/server/src/checkpointing apps/server/src/git apps/server/src/pullRequest packages/source-control-tangled infra/tangled-oauth scripts/fork-release-version.test.ts`
7. Push `paroxity/stable-$NEW` to `fork`. Run a draft build from that branch with `--ref paroxity/stable-$NEW`.
8. Report to the owner: the new base, the conflicts and how each was resolved, the gate results, and the draft release.
9. When the owner approves, fast-forward `paroxity/stable` with `git push fork paroxity/stable-$NEW:paroxity/stable` (never `--force`) and publish a build from `paroxity/stable`. If the push is refused because `paroxity/stable` moved, merge `fork/paroxity/stable` into the branch, rerun the gates, and push again.
