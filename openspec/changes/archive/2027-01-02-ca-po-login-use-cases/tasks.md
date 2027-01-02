# Tasks

Pure application-layer unit tests only (in-memory fakes + `NoOpLogger`; zero DB, HTTP, or `process.env` dependencies). Each use-case test file is independently runnable via `yarn vitest run app/domains/platform-operations/application/use-cases/<File>.test.ts`.

## 1. GetSuperAdminLoginStateUseCase (TDD)

- [x] 1.1 Red: write `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.test.ts` covering healthy form/SSO/dual-mode config snapshots, valid `rawRedirectTo` preservation, unsafe/missing `rawRedirectTo` fallback to `/${lang}/admin/country-accounts`, misconfigured deployment returning `hasConfigErrors: true` with zero leaked env var names/issues/secrets on the DTO, invalid/blank `lang` throwing `ValidationError` before config read or logging, missing/empty/wholly-invalid `AUTHENTICATION_SUPPORTED` throwing `ValidationError` without logging, single `logger.info` call on healthy evaluation, single `logger.warn` call on readiness errors or mixed invalid auth entries (omitting raw env values, raw `invalidEntries` strings, and `rawRedirectTo`), and config-port error propagation without logging. **Verify:** `yarn vitest run app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.test.ts` fails because `GetSuperAdminLoginState.ts` does not exist yet.
- [x] 1.2 Green: implement `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts` as a plain synchronous class per `design.md` D1–D2. **Verify:** `yarn vitest run app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.test.ts` passes in `<100ms`.

## 2. AuthenticateSuperAdminUseCase (TDD)

- [x] 2.1 Red: write `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.test.ts` covering valid login (mixed-case/padded email, whitespace-containing password passed unmodified, custom and fallback `redirectTo`, `compareAgainstDummy` not called), invalid/blank `lang` (`ValidationError` before any dependency call), zero auth methods (`ValidationError` before repo/hasher/logger), form auth disabled / SSO-only (`AuthorizationError` before repo/hasher/logger), empty/non-string password and blank/malformed email (uniform `AuthenticationError("Email or password do not match")` before repo/hasher), unknown email (`compareAgainstDummy` awaited with `command.password`, `compare` not called, uniform `AuthenticationError`), wrong password (`compare` called, `compareAgainstDummy` not called, uniform `AuthenticationError`), repo/hasher/config infrastructure errors propagating unlogged (including corrupt-row and case-variant duplicate errors), and exact `ILogger` spy assertions confirming one `info` line on success, one uniform `warn` line (`reason: "invalid_credentials"`) on every credential failure, and zero email/password/`passwordHash`/`rawRedirectTo` leakage. **Verify:** `yarn vitest run app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.test.ts` fails because `AuthenticateSuperAdmin.ts` does not exist yet.
- [x] 2.2 Green: implement `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts` as a plain class per `design.md` D1 and D3–D5. **Verify:** `yarn vitest run app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.test.ts` passes in `<100ms`.
- [x] 2.3 Refactor & import-hygiene check: simplify any duplicated logic cleanly, confirm zero Drizzle, NestJS, React Router, Express, `~/backend.server`, `~/utils`, `console.*`, or `process.env` imports or references under `app/domains/platform-operations/application/`, confirm `use-cases/.gitkeep` remains intact, and re-run `yarn vitest run app/domains/platform-operations/application/use-cases/`.

## 3. Quality Gates (1-10) & Stryker Mutation Audit

- [x] 3.1 Gate 1 of 10: `yarn vitest run app/domains/platform-operations/application/use-cases/` — both unit suites pass in `<100ms` after refactor.
- [x] 3.2 Gate 2 of 10: `npx tsc --noEmit --watch false` — zero TypeScript errors.
- [x] 3.3 Gate 3 of 10: `npx prettier --check <changed files>` — Prettier clean (fix only with scoped `npx prettier --write <changed files>`, never bulk `yarn format`).
- [x] 3.4 Gate 4 of 10: Anti-pattern review — check `.github/skills/anti-pattern-check/SKILL.md` with zero open findings (including AP-P0-12 no env var values logged).
- [x] 3.5 Gate 5 of 10: SOLID review — invoke `solid-reviewer` via fresh subagent and report every finding with a recommendation.
- [x] 3.6 Gate 6 of 10: Documentation review — one full-diff sweep by a fresh subagent confirming comments explain WHY, not WHAT, and use clean ASCII wording.
- [x] 3.7 Gate 7 of 10: Project conventions review — check `.github/copilot-instructions.md` with zero open findings.
- [x] 3.8 Gate 8 of 10: Code review — run `.github/skills/code-review/SKILL.md` in full via a fresh subagent and report every finding with a recommendation.
- [x] 3.9 Gate 9 of 10: Skipped — `ui-classification: non-visual`; change touches no `presentation/`, `routes/`, `components/`, `design-system/`, or style files. **Verify:** `yarn check:design-system --verify-spec --change "ca-po-login-use-cases" --base feature/926-super-admin-login-refactoring` passes cleanly.
- [x] 3.10 Gate 10 of 10: Skipped — Claude Code-only gate (not applicable in this environment).
- [x] 3.11 Test quality audit (`test-quality-auditor` / Stryker mutation testing): run `npx stryker run --mutate "app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts,app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts"` and resolve every real test gap found.

## 4. Mandatory Regression

- [x] 4.1 Run full PGlite + DOM regression suite (`yarn test:run2` sequentially across 3 Vitest shards `--shard=1/3`, `--shard=2/3`, `--shard=3/3` on this VM to avoid 10-minute command timeout). **Verify:** zero new failures; any failure is confirmed as pre-existing on `feature/926-super-admin-login-refactoring`, not assumed.

## 5. OpenSpec Validation

- [x] 5.1 Run `openspec validate "ca-po-login-use-cases" --strict`. **Verify:** exits 0 with zero errors or warnings.

## Workflow follow-up

- Present final state, quality gate outcomes, and Stryker mutation audit to the human and obtain approval to archive.
- Archive `ca-po-login-use-cases` via `openspec-archive-change` on `feature/ca-po-login-use-cases` before raising the PR targeting `feature/926-super-admin-login-refactoring`.
- Commit (without any AI co-author trailer), push, and open a PR targeting `feature/926-super-admin-login-refactoring`.
