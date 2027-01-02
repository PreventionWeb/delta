# Design

```yaml
ui-classification: non-visual
feature-prototype:
  status: not-required
  exception-reason: "Pure backend domain entities, value objects, and config readiness evaluator under app/domains/platform-operations/domain/ with zero UI presentation or interaction changes."
```

## Context

See `proposal.md` for motivation. Phase 1a (`#945`) created the `app/domains/platform-operations/` scaffold and added `AuthenticationError` to `~/shared/errors`. Currently `app/domains/platform-operations/domain/` holds only `.gitkeep`.

Key codebase constraints verified from source:

- **DB schema (`app/drizzle/schema/superAdminUsersTable.ts`):** `super_admin_users` has exactly five columns — `id` (`uuid` PK `NOT NULL`), `firstName` (`varchar(150)` nullable), `lastName` (`varchar(150)` nullable), `email` (`varchar(254) NOT NULL UNIQUE`), and `password` (`varchar(100) NOT NULL`). There is no `countryAccountsId` column and no `createdAt`/`updatedAt` columns.
- **Shared domain guards (`app/domains/shared/domain/assertNonEmptyString.ts`):** `assertNonEmptyString(value: unknown, fieldName: string): void` throws `ValidationError("${fieldName} must not be empty")` when `value` is not a string or is blank after trimming.
- **Language registry invariant (`openspec/specs/shared/shared-language-registry/spec.md`):** No second, independently-maintained list of supported language codes may exist in application code, and Clean Architecture domain files (`app/domains/*/domain/`) must not import `app/utils/*`.
- **Legacy quirks pinned in `tests/integration/routes/admin-login.characterization.test.ts`:**
  1. `getSafeRedirectTo()` (`login.tsx:307-320`) allows `/\evil.com`, control characters, non-admin routes, and `/admin/login` or `/admin/logout` loops.
  2. `configIsPublicUrlValid()` (`config.ts:215-240`) blindly prepends `https://` to any value lacking `http://`/`https://`, treating `ftp://invalid.example.org` as valid.
  3. `_configAuthSupported()` (`config.ts:82-108`) silently falls back to `["form"]` when `AUTHENTICATION_SUPPORTED` is empty or wholly invalid, making `login.tsx:289`'s "no authentication methods" guard unreachable.
  4. `example.env:11` sets `EMAIL_FROM='"Example (from example.env file)" <no-reply@example.com>'`, so `EMAIL_FROM` readiness validation must remain compatible with display-name sender format.

## Goals / Non-Goals

**Goals:**

- Implement the five pure, framework-free domain modules (`EmailAddress`, `SuperAdmin`, `SafeRedirectPath`, `AuthCapabilities`, `SystemReadinessReport`) and co-located Vitest unit tests under `app/domains/platform-operations/domain/`.
- Enforce every single-record `super_admin_users` DB constraint in `SuperAdmin.create()` while keeping `SuperAdmin.rehydrate()` structurally permissive for legacy rows (matching `DisasterEvent`/`DisasterRecord`).
- Reuse `assertNonEmptyString` from `~/domains/shared/domain/assertNonEmptyString`.
- Achieve high unit test and Stryker mutation-test coverage (`test-quality-auditor`) with zero DB/HTTP/env setup.

**Non-Goals:**

- No application ports, DTOs, or use cases (Phase 2a / 2b).
- No Drizzle repository, bcrypt hasher, `EnvSystemConfigAdapter`, or NestJS module wiring (Phase 3a).
- No edits to `app/routes/$lang+/admin+/login.tsx`, `app/utils/config.ts`, `app/backend.server/models/user/auth.ts`, or `tests/integration/routes/admin-login.characterization.test.ts` (Phase 4a).
- No Drizzle schema changes, migrations, or `fieldsDef` impact.
- Do not delete `app/domains/platform-operations/domain/.gitkeep` (additive-only, matching `app/domains/hazardous-events/domain/.gitkeep`).

## Decisions

### Decision 1: `EmailAddress` value object with trim + lowercase normalization

- **Choice:** `EmailAddress.create(raw: string)` calls `assertNonEmptyString(raw, "email")`, rejects ASCII control chars (`[\u0000-\u001F\u007F]`) on `raw` before trimming (so `trim()` cannot mask `\r`/`\n`/`\t`), then trims and lowercases `raw`, enforces `normalized.length <= 254` (`EmailAddress.MAX_LENGTH`, matching `varchar(254)`), and validates syntax via dot-atom local-part rules (``/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/``) and RFC 1123 DNS domain labels (`/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/`, at least two labels).
- **Rationale:** Prevents whitespace/case drift in lookups (`DrizzleSuperAdminRepository` in Phase 3a will compare case-insensitively), rejects malformed dot-atoms (`a..b@`, `.a@`, `a.@`) and invalid DNS labels (`@localhost`, `@.org`, `exa_mple.org`, `-example.org`, `>63`-char labels), and avoids ReDoS (linear-time patterns with bounded quantifiers).
- **Alternative considered:** Reusing `isValidEmail()` from `~/utils/email.ts` — rejected because domain modules cannot import `app/utils/*` (`email.ts` imports `nodemailer` and reads `process.env`), and `isValidEmail()` accepts `a@...` / `a@a..` and control characters.

### Decision 2: `SuperAdmin` entity with `create()` vs `rehydrate()` and explicit non-tenant scope

- **Choice:** Private constructor receiving an explicit by-name field copy produced by `validateStructure()` (`id`, `email`, `passwordHash`, `firstName`, `lastName`) so raw DB row extras cannot leak onto the entity.
  - `SuperAdmin.create(props)`: enforces `assertNonEmptyString(props.id, "id")`, `props.email instanceof EmailAddress`, `assertNonEmptyString(props.passwordHash, "passwordHash")`, `passwordHash` `<= 100` Unicode code points (`varchar(100)`), and `firstName`/`lastName` being `null` or a string whose trimmed length is `<= 150` Unicode code points (`varchar(150)`; blank trimmed strings normalize to `null`), matching PostgreSQL's character-count semantics.
  - `SuperAdmin.rehydrate(props)`: enforces structural checks (`id` and `passwordHash` via `assertNonEmptyString`, `email instanceof EmailAddress`, `firstName`/`lastName` being `null` or `string` with blank strings normalized to `null`) without enforcing `create()`'s max-length bounds so older stored rows remain loadable.
  - Cross-record `UNIQUE(email)` constraint on `super_admin_users` cannot be checked by a lone entity and is explicitly deferred to the repository/DB layer (Phase 3a).
- **Rationale:** Mirrors `DisasterEvent` and `DisasterRecord` conventions on `dev` and satisfies ADR-010's strict non-tenant operator boundary.
- **Alternative considered:** Accepting raw `email: string` inside `SuperAdminProps` — rejected because passing `EmailAddress` makes invalid/unnormalized emails unrepresentable inside the entity.

### Decision 3: `SafeRedirectPath` enforces same-language `/:lang/admin/<subpath>` without duplicating `VALID_LANGUAGES`

- **Choice:** `SafeRedirectPath.resolve(lang: string, rawRedirectTo?: string | null): SafeRedirectPath`:
  1. Validates `lang` with `assertNonEmptyString(lang, "lang")` and `/^[a-z]{2}(?:-[a-z0-9]+)*$/` (throws `ValidationError` if unsafe or uppercase; accepts all lowercase DELTA locales including `-debug` variants).
  2. Default fallback is `/${lang}/admin/country-accounts` (`isFallback = true`).
  3. Rejects (falling back, never throwing) any candidate that:
     - is nullish, non-string, empty, or has leading/trailing whitespace;
     - contains ASCII control chars (`[\u0000-\u001F\u007F]`), backslashes (`\`), or percent-encoded control chars / backslash (`/%(?:[01][0-9a-f]|7f|5c)/i`);
     - does not start with `/` or starts with `//`;
     - contains interior empty path segments (`rawPath.includes("//")`, while still allowing `//` inside query params);
     - fails bounded iterative `decodeURIComponent` per raw path segment (rejecting malformed `%`, non-stabilizing multi-encoding, `.`, `..`, `/`, `\`, or control chars on any decode pass);
     - fails WHATWG `new URL(candidate, "http://placeholder.invalid")` or changes `origin`;
     - has `decodedSegments.length !== segments.length`, fewer than 3 path segments, `segments[0] !== lang`, or `segments[1] !== "admin"`;
     - targets an auth-loop segment: `decodedSegments[2].toLowerCase()` in `["login", "logout", "login-preview"]`.
  4. Preserves normalized `parsed.pathname + parsed.search + parsed.hash` for accepted targets (`isFallback = false`).
- **Rationale:** Requiring `segments[0] === lang` guarantees the first path segment matches the already-validated route language without importing `app/utils/lang.backend.ts` and without duplicating `VALID_LANGUAGES` (`openspec/specs/shared/shared-language-registry/spec.md`). Iterative per-segment decoding before WHATWG URL resolution prevents single- and double-encoded traversal/loop bypasses (`%2e%2e`, `%252e%252e`, `%6cogin`, `%256cogin`), while `parsed.origin` guarantees host-relative confinement.
- **Alternative considered:** Hardcoding `VALID_LANGUAGES` inside `SafeRedirectPath.ts` — rejected because it violates `shared-language-registry/spec.md` ("No second, independently-maintained list of supported language codes SHALL exist in application code").

### Decision 4: `AuthCapabilities` strict parsing and ADR-003 error taxonomy

- **Choice:** `AuthCapabilities` defines `AUTH_METHOD_VALUES = ["form", "sso_azure_b2c"] as const` and `AuthMethod = (typeof AUTH_METHOD_VALUES)[number]`, storing `ReadonlySet<AuthMethod>` internally so `create(props)`, `fromMethods(methods)`, and `parseConfig(raw)` derive capabilities from the canonical method registry without duplicated `if/else` chains.
  - `parseConfig(raw)` splits on `,`, trims tokens, skips empty tokens, partitions recognized vs. deduplicated `invalidEntries` via `isAuthMethod`, sets `wasEmpty` when no non-empty tokens exist, and delegates capability construction to `fromMethods(validMethods)` with **no** silent fallback to `"form"`.
  - `assertAtLeastOneSupported()` throws `ValidationError` (422) when neither mode is configured; `assertFormAuthSupported()` throws `AuthorizationError` (403) when form auth is disabled, matching the Phase 2b roadmap contract and ADR-003.
- **Rationale:** Removes the legacy `_configAuthSupported()` quirk that silently re-enabled `"form"` when `AUTHENTICATION_SUPPORTED` was empty or wholly invalid, making `assertAtLeastOneSupported()` genuinely enforceable and giving `EnvSystemConfigAdapter` / use cases explicit `invalidEntries` for structured ADR-004 warning logs (zero `console.log`).
- **Alternative considered:** Throwing `ValidationError` from `assertFormAuthSupported()` — rejected because a disabled authentication mode is a policy/permission refusal (`403 AuthorizationError` per Phase 2b roadmap), not malformed input.

### Decision 5: `SystemReadinessReport` pure evaluator over `SystemConfigSnapshot`

- **Choice:** `SystemReadinessReport.evaluate(snapshot: SystemConfigSnapshot)` is a pure synchronous function returning a `SystemReadinessReport` (`isReady`, `hasErrors`, and a defensively copied `issues: readonly ReadinessIssue[]`).
  - Every `ReadinessIssue` contains only `{ variable: ReadinessConfigVariable; code: ReadinessIssueCode; message: string }` — static non-secret diagnostics, never echoing raw input values.
  - Checks all seven groups from legacy `validateRequiredEnvVars()` (`DATABASE_URL`, `SESSION_SECRET` + `NODE_ENV === "production"`, trimmed `EMAIL_TRANSPORT` accepting only `"file"` or `"smtp"` plus conditional `SMTP_*` when `"smtp"`, `EMAIL_FROM`, `AUTHENTICATION_SUPPORTED` missing or zero valid methods, conditional `SSO_AZURE_B2C_*` when `sso_azure_b2c` is enabled — including live `SSO_AZURE_B2C_USERFLOW_LOGIN` and `SSO_AZURE_B2C_USERFLOW_LOGIN_REDIRECT_URL` read by `loginGetCode()`/`azure-b2c.callback.tsx`/`ssoJwtVerify.server.ts`, excluding dead `SSO_AZURE_B2C_USERFLOW_LOGIN_ADMIN_REDIRECT_URL` — and `PUBLIC_URL`).
  - Validates `EMAIL_FROM` by rejecting ASCII control chars, extracting `<addr>` when angle-bracket display-name syntax is used (`"Name" <user@domain.org>`), and validating the extracted address via `EmailAddress.create()` — preserving `example.env` compatibility while rejecting broken senders (`"@."`, `"foo.bar@"`, `"a..b@example.org"`, CRLF injection).
  - Hardens `PUBLIC_URL`: rejects ASCII control chars, whitespace, backslashes, queries/fragments (`?`, `#`), embedded userinfo/credentials (`user:pass@`, `@`), empty-host HTTP(S) URLs (`/^https?:\/\/[/?#]/i`), non-HTTP(S) schemes (including numeric scheme-like values such as `ftp:21` and `javascript:3000`, plus `ftp://`, `javascript:`, `mailto:`), bare leading `/` paths (`"/just/a/path"`, `"//evil.com"`), and invalid non-IPv6 DNS hostnames (enforcing `<= 253` total length and RFC 1123 labels `/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/`), while accepting `http://`, `https://`, IPv4, IPv6 (`http://[::1]:3000`, `[::1]:3000`), and bare hostnames/host:port forms (`delta.example.org`, `delta.example.org:8443/app`, `localhost:3000`, `127.0.0.1:3000`).
- **Rationale:** Keeps all readiness rules 100% deterministic and unit-testable without mutating `process.env`; Phase 3a `EnvSystemConfigAdapter` will simply read `process.env` into `SystemConfigSnapshot` and call `SystemReadinessReport.evaluate()`.
- **Alternative considered:** Taking pre-computed booleans only in `SystemConfigSnapshot` — rejected because that would push business rules (`postgresql://` prefix, default dev secret in production, `PUBLIC_URL` scheme validation, `EMAIL_FROM` syntax) back into infrastructure (`EnvSystemConfigAdapter`), violating Clean Architecture Layer 1 ownership.

## TypeScript & Schema Surface

All new exports under `app/domains/platform-operations/domain/`:

- `EmailAddress.ts`:
  - `export class EmailAddress` (`static readonly MAX_LENGTH = 254`, `static create(raw: string): EmailAddress`, `get value(): string`, `equals(other: EmailAddress): boolean`, `toString(): string`)
- `SuperAdmin.ts`:
  - `export interface SuperAdminProps` (`readonly id: string; readonly email: EmailAddress; readonly passwordHash: string; readonly firstName: string | null; readonly lastName: string | null`)
  - `export interface SuperAdminJson` (`readonly id: string; readonly email: string; readonly firstName: string | null; readonly lastName: string | null`)
  - `export class SuperAdmin` (`static readonly NAME_MAX_LENGTH = 150`, `static readonly PASSWORD_HASH_MAX_LENGTH = 100`, `static create(props: SuperAdminProps): SuperAdmin`, `static rehydrate(props: SuperAdminProps): SuperAdmin`, readonly getters `id`, `email`, `passwordHash`, `firstName`, `lastName`, `toJSON(): SuperAdminJson`)
- `SafeRedirectPath.ts`:
  - `export class SafeRedirectPath` (`static readonly DEFAULT_ADMIN_SUBPATH = "/admin/country-accounts"`, `static resolve(lang: string, rawRedirectTo?: string | null): SafeRedirectPath`, `get value(): string`, `get isFallback(): boolean`, `equals(other: SafeRedirectPath): boolean`, `toString(): string`)
- `AuthCapabilities.ts`:
  - `export const AUTH_METHOD_VALUES = ["form", "sso_azure_b2c"] as const`
  - `export type AuthMethod = (typeof AUTH_METHOD_VALUES)[number]`
  - `export interface AuthCapabilitiesProps` (`readonly formEnabled: boolean; readonly ssoAzureB2CEnabled: boolean`)
  - `export interface ParsedAuthConfig` (`readonly capabilities: AuthCapabilities; readonly invalidEntries: readonly string[]; readonly wasEmpty: boolean`)
  - `export class AuthCapabilities` (`static create`, `static fromMethods`, `static parseConfig`, `isFormAuthSupported`, `isSsoAzureB2CSupported`, `hasAnySupported`, `assertAtLeastOneSupported`, `assertFormAuthSupported`)
- `SystemReadinessReport.ts`:
  - `export type ReadinessConfigVariable` (union of the 15 env var names)
  - `export type ReadinessIssueCode` (typed diagnostic code union)
  - `export interface ReadinessIssue` (`readonly variable: ReadinessConfigVariable; readonly code: ReadinessIssueCode; readonly message: string`)
  - `export interface SystemConfigSnapshot` (optional string fields for `databaseUrl`, `sessionSecret`, `nodeEnv`, `emailTransport`, `smtpHost`, `smtpPort`, `smtpUser`, `smtpPass`, `emailFrom`, `authenticationSupported`, `ssoAzureB2CTenant`, `ssoAzureB2CClientId`, `ssoAzureB2CClientSecret`, `ssoAzureB2CUserflowLogin`, `ssoAzureB2CUserflowLoginRedirectUrl`, `publicUrl`)
  - `export class SystemReadinessReport` (`static evaluate(snapshot: SystemConfigSnapshot): SystemReadinessReport`, `get isReady(): boolean`, `get hasErrors(): boolean`, `get issues(): readonly ReadinessIssue[]`)

- **Drizzle schema changes:** None.
- **Form-CSV-API `fieldsDef` impact:** None.

## Test Infrastructure

- **Unit tests:** Five co-located pure TypeScript test files (`app/domains/platform-operations/domain/*.test.ts`) running under Vitest's `node` project with zero DB, PGlite, HTTP, or `process.env` dependencies.
- **Mutation testing:** `test-quality-auditor` (Stryker) scoped specifically to `app/domains/platform-operations/domain/*.ts` (all 5 files contain real domain logic).
- **Regression suite:** Full `yarn test:run2` suite verified with zero new failures before archiving.

## Risks / Trade-offs

- **Intentional behavior hardening vs. legacy quirks → Mitigated at Phase 4a:** `SafeRedirectPath` (strict `/:lang/admin/<subpath>`), `SystemReadinessReport` (`ftp://` rejected in `PUBLIC_URL`, wholly invalid `AUTHENTICATION_SUPPORTED` reported as error), and `AuthCapabilities.parseConfig()` (no silent fallback to `"form"`) intentionally fix legacy bugs pinned as quirks in `tests/integration/routes/admin-login.characterization.test.ts`. Because Phase 1b does not touch `admin/login.tsx`, zero existing characterization tests break in Phase 1b; Phase 4a will explicitly update the tagged quirk assertions during server cutover.
- **Strict `EMAIL_FROM` vs. RFC 5322 display names → Mitigated:** Extracting `<addr>` when angle brackets are present and validating the extracted address via `EmailAddress.create()` preserves `example.env`'s `'"Example (from example.env file)" <no-reply@example.com>'` format while rejecting malformed senders and CRLF header injection.
- **Case-insensitive Super Admin email lookup → Tracked for Phase 3a:** `EmailAddress` lowercases inputs; Phase 3a's `DrizzleSuperAdminRepository` must query `super_admin_users.email` case-insensitively (`lower(email)`) so any pre-existing mixed-case DB row still authenticates cleanly.
