# Tasks

Pure unit tests only (zero DB, HTTP, or `process.env` dependencies). Each module group is independently runnable via `yarn vitest run app/domains/platform-operations/domain/<File>.test.ts`.

## 1. EmailAddress Value Object (TDD)

- [x] 1.1 Red: write `app/domains/platform-operations/domain/EmailAddress.test.ts` covering trim/lowercase normalization, `value`/`toString()`/`equals()`, rejection of empty/whitespace/non-string values (`assertNonEmptyString`), `254`-char boundary (`254` accepted, `255` rejected with `{ field: "email" }`), malformed addresses and control chars, and `@ts-expect-error` private-constructor check. **Verify:** `yarn vitest run app/domains/platform-operations/domain/EmailAddress.test.ts` fails because `EmailAddress.ts` does not exist yet.
- [x] 1.2 Green: implement `app/domains/platform-operations/domain/EmailAddress.ts` reusing `assertNonEmptyString` from `~/domains/shared/domain/assertNonEmptyString` per `design.md` Decision 1. **Verify:** `yarn vitest run app/domains/platform-operations/domain/EmailAddress.test.ts` passes with zero framework/utility imports.

## 2. SuperAdmin Entity (TDD)

- [x] 2.1 Red: write `app/domains/platform-operations/domain/SuperAdmin.test.ts` covering `create()` and `rehydrate()` factories, valid props and blank optional name normalization to `null`, zero `countryAccountsId` property, `assertNonEmptyString` checks on `id` and `passwordHash`, `EmailAddress` instance enforcement, `create()` DB column bounds (`passwordHash <= 100`, trimmed `firstName`/`lastName <= 150`, non-string/non-null rejection), `rehydrate()` permissive length handling for legacy rows, explicit field copying (extra input fields stripped, caller mutation isolated), and `@ts-expect-error` private-constructor / readonly-getter checks. **Verify:** `yarn vitest run app/domains/platform-operations/domain/SuperAdmin.test.ts` fails because `SuperAdmin.ts` does not exist yet.
- [x] 2.2 Green: implement `app/domains/platform-operations/domain/SuperAdmin.ts` reusing `assertNonEmptyString` and `EmailAddress` per `design.md` Decision 2. **Verify:** `yarn vitest run app/domains/platform-operations/domain/SuperAdmin.test.ts` passes with zero framework/utility imports.

## 3. SafeRedirectPath Value Object (TDD)

- [x] 3.1 Red: write `app/domains/platform-operations/domain/SafeRedirectPath.test.ts` covering valid `/:lang/admin/<subpath>` preservation (including query strings and hashes), `value`/`isFallback`/`toString()`/`equals()`, fallback to `/${lang}/admin/country-accounts` on `null`/`undefined`/empty/bare `/:lang/admin`, open-redirect/scheme/protocol-relative/backslash/encoded-`%5c`/control-char/encoded-newline/traversal (`..`, `%2e%2e`)/leading-whitespace rejection, non-admin and cross-language rejection, loop rejection (`/admin/login`, `/admin/LOGIN`, `/admin/login/extra`, `/admin/logout`, `/admin/login-preview`), and `ValidationError` on invalid/unsafe `lang` (while accepting `'en-debug'`). **Verify:** `yarn vitest run app/domains/platform-operations/domain/SafeRedirectPath.test.ts` fails because `SafeRedirectPath.ts` does not exist yet.
- [x] 3.2 Green: implement `app/domains/platform-operations/domain/SafeRedirectPath.ts` reusing `assertNonEmptyString` per `design.md` Decision 3 (no `app/utils` import, no duplicated `VALID_LANGUAGES`). **Verify:** `yarn vitest run app/domains/platform-operations/domain/SafeRedirectPath.test.ts` passes.

## 4. AuthCapabilities Value Object (TDD)

- [x] 4.1 Red: write `app/domains/platform-operations/domain/AuthCapabilities.test.ts` covering `create()` (boolean validation, all four combinations), `fromMethods()` (deduplication, unknown-method rejection), strict `parseConfig()` (valid combinations, whitespace trimming, empty/nullish `wasEmpty: true` with zero silent fallback, mixed valid+invalid capturing `invalidEntries`, wholly invalid producing `hasAnySupported === false`), `assertAtLeastOneSupported()`, and `assertFormAuthSupported()`. **Verify:** `yarn vitest run app/domains/platform-operations/domain/AuthCapabilities.test.ts` fails because `AuthCapabilities.ts` does not exist yet.
- [x] 4.2 Green: implement `app/domains/platform-operations/domain/AuthCapabilities.ts` per `design.md` Decision 4. **Verify:** `yarn vitest run app/domains/platform-operations/domain/AuthCapabilities.test.ts` passes.

## 5. SystemReadinessReport Evaluator (TDD)

- [x] 5.1 Red: write `app/domains/platform-operations/domain/SystemReadinessReport.test.ts` covering fully valid `file` and `smtp` and `sso_azure_b2c` snapshots, missing/non-`postgresql://` `DATABASE_URL`, missing `SESSION_SECRET` and production-only default secret check, missing `EMAIL_TRANSPORT` and conditional `SMTP_*` checks, missing/invalid `EMAIL_FROM` (including acceptance of display-name format `'"Example" <no-reply@example.com>'`), missing/wholly-invalid `AUTHENTICATION_SUPPORTED` and conditional `SSO_AZURE_B2C_*` checks, missing/invalid `PUBLIC_URL` (rejecting `ftp://invalid.example.org` and malformed URLs while accepting `http://`, `https://`, and bare hostnames), zero secret value leakage in serialized `issues`, and defensive copying of `report.issues`. **Verify:** `yarn vitest run app/domains/platform-operations/domain/SystemReadinessReport.test.ts` fails because `SystemReadinessReport.ts` does not exist yet.
- [x] 5.2 Green: implement `app/domains/platform-operations/domain/SystemReadinessReport.ts` reusing `AuthCapabilities.parseConfig` per `design.md` Decision 5. **Verify:** `yarn vitest run app/domains/platform-operations/domain/SystemReadinessReport.test.ts` passes.
- [x] 5.3 Refactor & import-hygiene check: simplify any duplicated helpers across the five domain modules, confirm zero imports from `drizzle-orm`, `@nestjs`, `react-router`, `express`, `~/backend.server`, `~/utils`, and zero `process.env` reads under `app/domains/platform-operations/domain/`, and verify `yarn vitest run app/domains/platform-operations/domain/` passes completely.

## 6. Quality Gates (1–10) & Mutation Audit

- [x] 6.1 Gate 1 of 10: `yarn vitest run app/domains/platform-operations/domain/` — all 5 unit suites pass after refactor.
- [x] 6.2 Gate 2 of 10: `npx tsc --noEmit --watch false` — zero TypeScript errors (including no unused `@ts-expect-error`).
- [x] 6.3 Gate 3 of 10: `npx prettier --check app/domains/platform-operations/domain/*.ts` — Prettier clean (fix only scoped files with `npx prettier --write`, never bulk `yarn format`).
- [x] 6.4 Gate 4 of 10: Anti-pattern review — check `.github/skills/anti-pattern-check/SKILL.md`; verify zero open findings.
- [x] 6.5 Gate 5 of 10: SOLID review — invoke `solid-reviewer` agent via fresh subagent; verify zero open findings.
- [x] 6.6 Gate 6 of 10: Documentation review — comments explain WHY not WHAT, compacted without losing meaning; one full-diff sweep via a fresh subagent.
- [x] 6.7 Gate 7 of 10: Project conventions review — check `.github/copilot-instructions.md`; verify zero open findings.
- [x] 6.8 Gate 8 of 10: Code review — run `.github/skills/code-review/SKILL.md` in full via a fresh subagent; resolve all findings before continuing.
- [x] 6.9 Gate 9 of 10: Design system, accessibility & prototype parity review — **skipped** (`ui-classification: non-visual`; zero changes under `app/domains/*/presentation/`, `app/routes/`, `app/components/`, `app/design-system/`, or styles; verify `yarn check:design-system --change "ca-po-login-domain" --base feature/926-super-admin-login-refactoring` passes).
- [x] 6.10 Gate 10 of 10: Independent second-opinion review (Claude Code only — skip if unavailable in this environment).
- [x] 6.11 Test quality check: invoke `test-quality-auditor` (Stryker mutation testing) scoped to `app/domains/platform-operations/domain/{EmailAddress,SuperAdmin,SafeRedirectPath,AuthCapabilities,SystemReadinessReport}.ts` and resolve any real test gap found (4 real gaps identified & closed; final score 579/651 = 88.94% raw, 579/594 = 97.47% non-static, 0 real gaps remaining).

## 7. Regression

- [x] 7.1 Run full PGlite + DOM regression suite (`yarn test:run2`) and confirm zero new failures (verified across 3 Vitest shards `--shard=1/3..3/3`: 339/339 test files, 6,736 passed, 1 todo, 0 failed).

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `/openspec-archive-change` for `ca-po-login-domain` on branch `feature/ca-po-login-domain` before raising the PR targeting `feature/926-super-admin-login-refactoring`.
