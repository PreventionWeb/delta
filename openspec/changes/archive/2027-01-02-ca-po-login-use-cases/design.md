# Design

```yaml
ui-classification: non-visual
feature-prototype:
  status: not-required
  exception-reason: "Pure application-layer use cases and unit tests under app/domains/platform-operations/application/use-cases/ with zero UI presentation or interaction changes."
```

## Context

See `proposal.md` for motivation. Phase 1b (`#946`) delivered the pure domain layer (`EmailAddress`, `SuperAdmin`, `SafeRedirectPath`, `AuthCapabilities`, `SystemReadinessReport`), and Phase 2a (`#947`) delivered the type-only ports (`ISuperAdminRepository`, `IPasswordHasher`, `ISystemConfigPort`) and zero-import DTOs (`GetSuperAdminLoginStateQuery`, `SuperAdminLoginStateDto`, `AuthenticateSuperAdminCommand`, `AuthenticateSuperAdminResult`).

Existing Clean Architecture precedent (`app/domains/notices/application/use-cases/CreateNotice.ts`, `app/domains/notices/infrastructure/NoticesModule.server.ts`) keeps use cases as plain TypeScript classes with constructor injection (no NestJS decorators) wired via `useFactory` in the NestJS module (`PlatformOperationsModule.server.ts` in Phase 3a). Structured logging uses `ILogger` (`~/shared/logging/ILogger`) with `NoOpLogger` (`~/shared/logging/NoOpLogger`) in unit tests. Domain errors (`ValidationError`, `AuthorizationError`, `AuthenticationError`) come from `~/shared/errors`.

Currently `app/domains/platform-operations/application/use-cases/` contains only `.gitkeep`.

## Goals / Non-Goals

**Goals:**

- Implement `GetSuperAdminLoginStateUseCase` and `AuthenticateSuperAdminUseCase` using only domain modules, Phase 2a ports/DTOs, `ILogger`, and `~/shared/errors`.
- Prove all auth-gating, redirect fallback, timing-oracle mitigation, uniform error, and secret-free logging rules via fast unit tests (`<100ms`) and Stryker mutation testing.

**Non-Goals:**

- No NestJS adapters, DI tokens, or `PlatformOperationsModule.server.ts` wiring (Phase 3a).
- No React Router route changes, cookie handling, CSRF verification, or HTTP status mapping (Phase 4a).
- No UI redesign, i18next namespace, or `PasswordField` primitive (Phase 5).
- No Drizzle schema changes, migrations, or `fieldsDef` impact (Form-CSV-API pipeline untouched).
- Do not modify Phase 1b domain files, Phase 2a ports/DTOs, or delete `app/domains/platform-operations/application/use-cases/.gitkeep`.

## Types & Classes Added

### 1. `app/domains/platform-operations/application/use-cases/GetSuperAdminLoginState.ts`

```ts
export class GetSuperAdminLoginStateUseCase {
	constructor(
		private readonly logger: ILogger,
		private readonly systemConfigPort: ISystemConfigPort,
	) {}

	execute(query: GetSuperAdminLoginStateQuery): SuperAdminLoginStateDto;
}
```

### 2. `app/domains/platform-operations/application/use-cases/AuthenticateSuperAdmin.ts`

```ts
export class AuthenticateSuperAdminUseCase {
	constructor(
		private readonly logger: ILogger,
		private readonly superAdminRepository: ISuperAdminRepository,
		private readonly passwordHasher: IPasswordHasher,
		private readonly systemConfigPort: ISystemConfigPort,
	) {}

	async execute(
		command: AuthenticateSuperAdminCommand,
	): Promise<AuthenticateSuperAdminResult>;
}
```

No new DTO or port interfaces are added; both use cases consume Phase 2a's `SuperAdminLoginDto.ts` and `ports/*.ts` verbatim.

## Decisions

### D1. Plain constructor injection (no NestJS decorators)

- **Choice:** Both use cases are plain TypeScript classes with constructor parameters matching DELTA's `CreateNoticeUseCase` / `GetNoticeByIdUseCase` precedent.
- **Rationale:** Keeps Layer 2 free of `@nestjs/common` imports (`@Injectable()`, `@Inject()`), matching Phase 3a's `useFactory` wiring in `PlatformOperationsModule.server.ts`.

### D2. Synchronous `GetSuperAdminLoginStateUseCase.execute()` and AP-P0-12-safe logging

- **Choice:** Keep `execute(query)` synchronous (returning `SuperAdminLoginStateDto`), call `SafeRedirectPath.resolve()` before `systemConfigPort.getConfigSnapshot()`, fail fast with `assertAtLeastOneSupported()` (`ValidationError` 422, unlogged) before `SystemReadinessReport.evaluate(snapshot)`, and emit exactly one `logger.warn` (when `report.hasErrors || parsedAuth.invalidEntries.length > 0`) or `logger.info` line.
- **Rationale:** Every dependency (`SafeRedirectPath`, `ISystemConfigPort`, `AuthCapabilities`, `SystemReadinessReport`) is synchronous, so `async` would add an unused Promise wrapper. Logging `issueCodes`, `issueVariables`, `issueCount`, and `invalidAuthEntryCount` (never raw env var values, raw `parsedAuth.invalidEntries` strings, or `rawRedirectTo`) prevents secret or malformed-token leakage into logs (ADR-004, AP-P0-12).

### D3. Gate order in `AuthenticateSuperAdminUseCase` reusing `ISystemConfigPort`

- **Choice:** Inject `ISystemConfigPort` directly (no extra `IAuthConfigPort` wrapper) and check gates in order: `SafeRedirectPath.resolve(command.lang, command.rawRedirectTo)` -> `capabilities.assertAtLeastOneSupported()` (`ValidationError` 422) -> `capabilities.assertFormAuthSupported()` (`AuthorizationError` 403).
- **Rationale:** Avoids introducing a fourth port interface for a single field read; unit tests supply minimal snapshots (`{ authenticationSupported: "form" }`) and `AuthenticateSuperAdminUseCase` reads no other snapshot field. Checking `lang` and auth-mode gates before any DB or bcrypt call fails fast and keeps SSO-only deployments from querying `super_admin_users`.

### D4. Pre-lookup rejection of blank/malformed credentials as uniform `AuthenticationError`

- **Choice:** Before calling `superAdminRepository.findByEmail`, reject non-string or empty `command.password` (without trimming, preserving spaces as valid password characters) and any `ValidationError` from `EmailAddress.create(command.email)` with the identical `AuthenticationError("Email or password do not match")` used for unknown email and wrong password. Re-throw any unexpected non-`ValidationError`.
- **Rationale:** Matches legacy `/en/admin/login` behavior (no distinction between blank/malformed and wrong credentials) and closes the Phase 2a Gate 8 empty-password timing-oracle edge case because neither existing nor unknown accounts touch DB or bcrypt on empty/malformed inputs.

### D5. Security audit logging inside `AuthenticateSuperAdminUseCase` (ADR-004 single-log handoff)

- **Choice:** Emit exactly one `logger.warn({ msg: "super_admin_login.failed", reason: "invalid_credentials" })` for every credential rejection (blank/malformed input, unknown email, wrong password) and exactly one `logger.info({ msg: "super_admin_login.succeeded", superAdminId: superAdmin.id, redirectFallbackUsed: redirect.isFallback })` on success. Never log `command.email`, `command.password`, `passwordHash`, `command.rawRedirectTo`, or `superAdminId` on failure.
- **Rationale:** Centralizes security audit events at the use-case boundary so any future consumer (REST/API or web route) emits the exact same uniform audit record.
- **Phase 4a handoff contract (ADR-004 single-log rule):** Because `AuthenticateSuperAdminUseCase` logs `super_admin_login.failed` before throwing `AuthenticationError`, Phase 4a's route handler MUST map `AuthenticationError` to the HTTP response **without re-logging it** so each failed login produces exactly one log line.

### D6. Test strategy: pure unit tests + Stryker mutation testing

- **Choice:** Co-located Vitest unit tests (`GetSuperAdminLoginState.test.ts`, `AuthenticateSuperAdmin.test.ts`) using in-memory fakes and `NoOpLogger` (zero DB/PGlite/real PostgreSQL/HTTP/`process.env` needed), plus Stryker mutation testing (`test-quality-auditor`) scoped to both use-case files, plus full sharded `yarn test:run2` regression.
- **Rationale:** Pure application logic executes in `<100ms` without database setup; Phase 3a covers PGlite/bcrypt/env integration tests.

## Risks / Trade-offs

- **Risk: Double-logging `AuthenticationError` in Phase 4a.**
  - **Mitigation:** Documented explicitly in D5 as a Phase 4a handoff contract (`route handler MUST NOT re-log AuthenticationError`).
- **Risk: `ISystemConfigPort` exposes unused secret-bearing fields to `AuthenticateSuperAdminUseCase` (Phase 2a Gate 5 advisory).**
  - **Mitigation:** `AuthenticateSuperAdminUseCase` reads only `snapshot.authenticationSupported`, never copies or logs `snapshot`, and unit tests verify behavior with minimal snapshots.
- **Risk: Timing uniformity on unknown emails depends on Phase 3a's `BcryptPasswordHasher`.**
  - **Mitigation:** Unit tests and Stryker verify `compareAgainstDummy` is called (and `compare` is not) when `findByEmail` returns `null`; Phase 3a integration tests verify real rounds-10 bcrypt work.
