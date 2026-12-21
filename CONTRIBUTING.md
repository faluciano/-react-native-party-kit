# Contributing to couch-kit

A TypeScript framework for Android TV party games using phones as controllers.

This project has a [Code of Conduct](./CODE_OF_CONDUCT.md). By participating,
you are expected to uphold it.

## Development Setup

**Package manager:** Bun, at the version pinned in the root `package.json` `packageManager` field

```bash
bun install        # install dependencies
bun run build      # build all packages
bun run test       # run tests
bun run lint       # Prettier formatting check + unawaited-promise check
bun run format     # apply Prettier formatting
bun run typecheck  # type-check
```

There is no ESLint. `bun run lint` fails if any source, test, or script file is
not Prettier-formatted; run `bun run format` to fix it. It also runs
[oxlint](https://oxc.rs/docs/guide/usage/linter) with one type-aware rule,
`no-floating-promises`, over package sources and scripts: a promise must be
awaited, handled, or marked as deliberately ignored with `void`.

## Monorepo Structure

Seven packages under `packages/`:

| Package               | Description                                 |
| --------------------- | ------------------------------------------- |
| `@couch-kit/core`     | Shared types, protocol, reducer             |
| `@couch-kit/runtime`  | Transport-neutral authoritative game state  |
| `@couch-kit/client`   | React hooks for phone controllers           |
| `@couch-kit/display`  | Browser display host for relay mode         |
| `@couch-kit/host`     | React Native TV host                        |
| `@couch-kit/cli`      | CLI tools (bundle, simulate, scaffold)      |
| `@couch-kit/devtools` | Debug overlay component for web controllers |

Two unpublished relay services under `services/` (outside the workspace):

| Service                 | Description                                             |
| ----------------------- | ------------------------------------------------------- |
| `services/relay`        | Single-process Bun relay (reference / self-host)        |
| `services/relay-worker` | Cloudflare Workers + Durable Objects relay (production) |

Relay tests live in `services/relay/tests` and are not run by `bun run test`;
run `bun test` from `services/relay` (CI does this in the `relay` job).

## Making Changes

1. Create a branch from `main`
2. Make your changes
3. Commit and push using [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `fix(client): ...`, `feat(host): ...`, `perf(runtime): ...`, `chore: ...`)
4. Open a PR to `main` (keep the PR title in Conventional Commits format when squash-merging)
5. CI runs: lint (Prettier formatting check, unawaited-promise check and typecheck), test, relay, and build
6. Get review and merge

## Commit Conventions & Versioning

This project uses [release-please](https://github.com/googleapis/release-please) with [Conventional Commits](https://www.conventionalcommits.org/) for automated versioning and changelog generation:

- `fix:` / `perf:` / `revert:` / `deps:` — triggers a **patch** release for touched packages
- `feat:` — triggers a **minor** release for touched packages
- `feat!:` / `fix!:` or a `BREAKING CHANGE:` footer — triggers a **major** release for `>=1.0.0` packages (`@couch-kit/host`, `@couch-kit/devtools`) and a **minor** release for `0.x` packages (`bump-minor-pre-major: true`)
- `chore:`, `docs:`, `test:`, `refactor:`, `ci:`, `build:`, `style:` — do not trigger a release on their own
- Workspace dependents of bumped packages automatically receive a patch bump via `release-please`'s `node-workspace` plugin while keeping `workspace:*` intact in `package.json`

## Release Process

Releases are automated via GitHub Actions (`.github/workflows/release.yml`):

1. When releasable commits merge to `main`, `release-please` opens (or updates) a **Release PR** that bumps affected `package.json` versions, updates `.release-please-manifest.json`, and updates `CHANGELOG.md` files
2. Auto-merge (`--squash`) is enabled on the Release PR once CI checks pass
3. When the Release PR merges to `main`, the release workflow:
   - Creates git tags (e.g., `@couch-kit/core@0.12.0`) and GitHub Releases via `release-please`
   - Builds, tests, and publishes the released packages to npm via `scripts/publish.ts` using OIDC trusted publishing

> **Tip:** The release workflow can also be triggered manually from the GitHub Actions tab via `workflow_dispatch` (with `publish: true` to re-run idempotent npm publishing if needed).

### Release Cadence

- **Regular releases** — Release PRs auto-merge once CI passes
- **Hotfixes** — Merge a `fix:` PR to `main` and the resulting Release PR ships automatically
- **Breaking changes** — Review and coordinate breaking PRs with dependents before merging to `main`

## Maintainer Reference

### npm Trusted Publishing (OIDC)

Packages are published from CI using [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) via GitHub Actions OIDC — **no long-lived `NPM_TOKEN` is required**. The release workflow has `id-token: write` permission and a recent npm CLI; npm exchanges a short-lived, workflow-scoped credential at publish time, and [provenance](https://docs.npmjs.com/generating-provenance-statements) is generated automatically.

One-time setup per package (maintainer, on npmjs.com):

1. Go to [npmjs.com](https://www.npmjs.com) → **Packages** → the package → **Settings** → **Trusted Publisher**
2. Select **GitHub Actions** and configure:
   - **Organization or user:** `faluciano`
   - **Repository:** `react-native-couch-kit`
   - **Workflow filename:** `release.yml`
   - **Environment:** leave blank (the release job does not use a GitHub Environment)
3. Repeat for every published package: `@couch-kit/core`, `@couch-kit/runtime`, `@couch-kit/client`, `@couch-kit/display`, `@couch-kit/host`, `@couch-kit/cli`, `@couch-kit/devtools`
4. (Recommended) After verifying a publish works, set each package's **Publishing access** to **"Require two-factor authentication and disallow tokens"** for maximum security.
5. Enable "Allow GitHub Actions to create and approve pull requests" in repo Settings → Actions → General → Workflow permissions.

> The previous `NPM_TOKEN` repository secret is no longer used and can be revoked once trusted publishing is confirmed working.

### Branch Protection

The `main` branch has protection rules:

- PRs are required (no direct pushes)
- CI status checks must pass: `lint`, `test`, `build`
- Stale approvals are dismissed on new pushes

To configure branch protection via CLI:

```bash
gh api repos/{owner}/{repo}/branches/main/protection \
  --method PUT \
  --field required_status_checks='{"strict":true,"contexts":["lint","test","build"]}' \
  --field enforce_admins=false \
  --field required_pull_request_reviews='{"dismiss_stale_reviews":true,"required_approving_review_count":0}' \
  --field restrictions=null
```

## License

MIT
