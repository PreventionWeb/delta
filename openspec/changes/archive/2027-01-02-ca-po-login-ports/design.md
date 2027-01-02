# Design

```yaml
ui-classification: non-visual
feature-prototype:
  status: not-required
  exception-reason: "Type-only application port and DTO contracts under app/domains/platform-operations/application/ with zero UI presentation or interaction changes."
```

## Context

See `proposal.md` for motivation. Phase 1b (`#946`) delivered the pure domain layer under `app/domains/platform-operations/domain/`:

- `EmailAddress` (`EmailAddress.ts`) — normalized, validated Super Admin email address (`<= 254` chars).
- `SuperAdmin` (`SuperAdmin.ts`) — non-tenant global operator entity (`create()`, `rehydrate()`, `SuperAdminJson` omitting `passwordHash`).
- `SafeRedirectPath` (`SafeRedirectPath.ts`) — same-language `/:lang/admin/<subpath>` redirect validator.
- `AuthCapabilities` (`AuthCapabilities.ts`) — strict `parseConfig(raw)` and capability assertions (`form`, `sso_azure_b2c`).
- `SystemReadinessReport` (`SystemReadinessReport.ts`) — pure `evaluate(snapshot)` over the 16-field `SystemConfigSnapshot` interface.

Legacy code currently couples these concerns across:

- `app/routes/$lang+/admin+/login.tsx` (`loader`, `action`, `validateRequiredEnvVars`, `LoginLoaderData`, `LoginActionData`, CSRF handling).
- `app/backend.server/models/user/auth.ts` (`superAdminLogin`).
- `app/db/queries/superAdminUsers.ts` (`getSuperAdminUserByEmail`).
- `app/utils/passwordUtil.ts` (`passwordHashCompare` wrapping `bcryptjs`).

ADR-010 defines `platform-operations` as a global, non-tenant bounded context (`super_admin_users` has no `countryAccountsId` column). Currently `app/domains/platform-operations/application/ports/` and `dto/` contain only `.gitkeep`.

## Goals / Non-Goals

**Goals:**

- Define minimal, framework-free TypeScript port and DTO interfaces that Phase 2b use cases and Phase 3a adapters implement and consume verbatim.
- Preserve non-secret boundaries at the application ↔ presentation seam.
- Keep zero runtime, ORM, HTTP, logger, or `process.env` coupling in `app/domains/platform-operations/application/`.

**Non-Goals:**

- No use-case implementations or unit/Stryker tests (Phase 2b).
- No Drizzle repository, bcrypt hasher, env adapter, DI tokens, or NestJS module wiring (Phase 3a).
- No route, UI, session cookie, or CSRF cookie changes (Phase 4a).
- No Drizzle schema changes, migrations, or `fieldsDef` impact (Form-CSV-API pipeline is untouched).
- Do not delete `app/domains/platform-operations/application/ports/.gitkeep` or `dto/.gitkeep`.

## Types Added

### 1. `app/domains/platform-operations/application/ports/ISuperAdminRepository.ts`

Imports (type-only):

- `import type { EmailAddress } from "../../domain/EmailAddress";`
- `import type { SuperAdmin } from "../../domain/SuperAdmin";`

```ts
export interface ISuperAdminRepository {
	findByEmail(email: EmailAddress): Promise<SuperAdmin | null>;
}
```

### 2. `app/domains/platform-operations/application/ports/IPasswordHasher.ts`

Imports: none.

```ts
export interface IPasswordHasher {
	compare(plaintext: string, passwordHash: string): Promise<boolean>;
	compareAgainstDummy(plaintext: string): Promise<void>;
}
```

### 3. `app/domains/platform-operations/application/ports/ISystemConfigPort.ts`

Imports (type-only):

- `import type { SystemConfigSnapshot } from "../../domain/SystemReadinessReport";`

```ts
export interface ISystemConfigPort {
	getConfigSnapshot(): SystemConfigSnapshot;
}
```

### 4. `app/domains/platform-operations/application/dto/SuperAdminLoginDto.ts`

Imports: none.

```ts
export interface GetSuperAdminLoginStateQuery {
	readonly lang: string;
	readonly rawRedirectTo?: string | null;
}

export interface SuperAdminLoginStateDto {
	readonly redirectTo: string;
	readonly isFormAuthSupported: boolean;
	readonly isSSOAuthSupported: boolean;
	readonly hasConfigErrors: boolean;
}

export interface AuthenticateSuperAdminCommand {
	readonly email: string;
	readonly password: string;
	readonly lang: string;
	readonly rawRedirectTo?: string | null;
}

export interface AuthenticateSuperAdminResult {
	readonly superAdminId: string;
	readonly redirectTo: string;
}
```

## Decisions

### D1. `ISuperAdminRepository.findByEmail(email: EmailAddress): Promise<SuperAdmin | null>`

- **Choice:** Accept validated `EmailAddress`, omit any `tenantId` or `tx` parameter, match case-insensitively (`lower(email)`), and resolve `null` when absent.
- **Rationale:** Accepting `EmailAddress` prevents unnormalized or invalid strings from reaching persistence queries. Omitting `tenantId`/`countryAccountsId` follows ADR-010's global operator model. Omitting `tx` matches the single read-only login lookup (no multi-step transaction joins). Returning `null` instead of throwing `NotFoundError` lets Phase 2b's `AuthenticateSuperAdminUseCase` execute `compareAgainstDummy` and emit a uniform `AuthenticationError` (HTTP 401), avoiding account-existence disclosure.
- **Alternative rejected:** Throwing `NotFoundError` on missing row — forces exception-based control flow in the timing-critical authentication path and risks differentiating missing users from bad passwords.

### D2. `IPasswordHasher` with `compare` and `compareAgainstDummy(): Promise<void>`

- **Choice:** Expose `compare(plaintext, passwordHash): Promise<boolean>` (returning `false` on empty/mismatched inputs without throwing) and `compareAgainstDummy(plaintext): Promise<void>`.
- **Rationale:** Isolates `bcryptjs` from Layer 2 and makes the email-enumeration timing-oracle mitigation explicit in the contract. Returning `Promise<void>` from `compareAgainstDummy` makes it impossible for callers to accidentally branch on a dummy comparison boolean.
- **Alternative rejected:** Passing a fake hash constant from the use case into `compare()` — leaks bcrypt hash formatting details into the application layer.

### D3. `ISystemConfigPort.getConfigSnapshot(): SystemConfigSnapshot`

- **Choice:** Synchronous single-method port returning Phase 1b's 16-field `SystemConfigSnapshot` directly.
- **Rationale:** Reading `process.env` is synchronous and point-in-time. Reusing `SystemConfigSnapshot` keeps `AuthCapabilities.parseConfig(snapshot.authenticationSupported)` and `SystemReadinessReport.evaluate(snapshot)` strictly inside Layer 1/2, leaving Phase 3a's `EnvSystemConfigAdapter` a zero-logic, zero-logging env reader.
- **Alternative rejected:** Adding `getAuthCapabilities()` on `ISystemConfigPort` — duplicates policy parsing across the infrastructure adapter and drifts from `SystemReadinessReport.evaluate(snapshot)`.

### D4. Plain serializable `SuperAdminLoginDto.ts` excluding `csrfToken` and secrets

- **Choice:** Export four `readonly` interfaces containing only primitive serializable fields with zero imports.
- **Rationale:** `GetSuperAdminLoginStateQuery` and `AuthenticateSuperAdminCommand` accept raw boundary strings (`lang`, `rawRedirectTo`, `email`, `password`) so Phase 2b use cases own domain value-object creation and error mapping. `SuperAdminLoginStateDto` collapses readiness evaluation to `hasConfigErrors: boolean`, preventing env var names, `ReadinessIssue[]`, `invalidEntries`, or secrets from leaking to the loader/UI. `csrfToken` is intentionally omitted because CSRF token generation and cookie signing belong to Phase 4a's HTTP adapter (`superAdminSessionCookieAdapter.server.ts`). `AuthenticateSuperAdminResult` exposes only `superAdminId` (for session creation) and validated `redirectTo`, never `passwordHash`, `SuperAdmin`, or credentials.
- **Alternative rejected:** Including `ReadinessIssue[]` or `csrfToken` on `SuperAdminLoginStateDto` — either leaks internal deployment configuration across the presentation boundary or couples the application layer to HTTP cookies.

### D5. Type-only verification (no `*.test.ts`, no Stryker, no DB test suite)

- **Choice:** Add no runtime test file and skip Stryker mutation testing for Phase 2a. Verify with `npx tsc --noEmit --watch false`, import-hygiene checks, and mandatory full PGlite regression (`yarn test:run2`).
- **Rationale:** All four files are pure TypeScript interface declarations with zero executable runtime code. This matches roadmap step 2a, `openspec/config.yaml` (test quality applies only to real implementation logic), and archived precedent `2026-12-22-ca-de-event-cost-projection-port` D5. Neither PGlite nor a real PostgreSQL DB is needed to test these contracts; Phase 2b tests use cases with in-memory fakes + Stryker, and Phase 3a tests concrete adapters against PGlite/bcrypt/env.

## Risks / Trade-offs

- **Risk: Contract drift in Phases 2b/3a/4a.**
  - **Mitigation:** Cross-checked all signatures and optionality against Phase 1b's `SystemConfigSnapshot`/`EmailAddress`/`SuperAdmin` exports and legacy consumers (`login.tsx`, `auth.ts`, `superAdminUsers.ts`, `passwordUtil.ts`).
- **Risk: Missing dummy-hash execution or case-sensitive email lookup in adapters.**
  - **Mitigation:** Contract semantics are pinned in `super-admin-login-ports/spec.md` and will be enforced by Phase 2b unit tests (verifying `compareAgainstDummy` is called when `findByEmail` returns `null`) and Phase 3a PGlite integration tests.
