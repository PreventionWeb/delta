# Tasks

Tests are unit tests only. They do not prove tenant scoping: that is tested against a database in 5b.

## 1. DisasterRecord entity (TDD)

- [x] 1.1 Red: write `app/domains/disaster-events/domain/DisasterRecord.test.ts`. **Verify:**
      `yarn vitest run app/domains/disaster-events/domain/DisasterRecord.test.ts` fails because
      `DisasterRecord.ts` does not exist. Cases:
  - a linked record exposes `id`, `tenantId` and `disasterEventId` as given;
  - `disasterEventId` given as `null`, `undefined` or `""` is `null`;
  - `it.each` over `""`, `"   "`, `null`, `undefined` and `42`, for `id` and for `tenantId`: throws
    `ValidationError` with the message "`<field>` must not be empty";
  - changing all three values on the props object afterwards does not change the entity;
  - an input that also holds `approvalStatus` leaves no trace of it on the entity (compare the
    serialised entity, not only its getters);
  - compile-time checks with `@ts-expect-error`, in a function that is never called, as in
    `HazardousEvent.test.ts`: `new DisasterRecord(...)`, and assigning to each of the three fields.
- [x] 1.2 Green: write `app/domains/disaster-events/domain/DisasterRecord.ts` per design.md D1 to D4.
      **Verify:** the 1.1 command passes, and the file's only import is `ValidationError` from
      `~/shared/errors`.
- [x] 1.3 Refactor: keep comments to short WHY lines, and delete
      `app/domains/disaster-events/domain/.gitkeep`. **Verify:** the 1.1 command still passes.

## 2. IDisasterRecordRepository port

- [x] 2.1 Write `app/domains/disaster-events/application/ports/IDisasterRecordRepository.ts` with
      `findById` only, its `@throws {NotFoundError}` contract in one doc comment, and type-only
      imports. Delete `app/domains/disaster-events/application/ports/.gitkeep`. Do not write a test
      file: the port spec's `findById` scenarios are first tested in 5b (design.md D5). **Verify:**
      `yarn tsc` reports no errors, and the file's only imports are `import type` lines for
      `DisasterRecord` and `Tx`.

## 3. Quality gates

- [x] 3.1 Gate 1: `yarn vitest run app/domains/disaster-events/domain/DisasterRecord.test.ts` passes.
- [x] 3.2 Gate 2: `yarn tsc` reports zero errors, including no unused `@ts-expect-error`.
- [x] 3.3 Gate 3: `yarn format:check` reports none of this change's files. Fix with
      `npx prettier --write <changed files>` only, never a repo-wide `yarn format`.
- [x] 3.4 Gate 4: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`. **Verify:**
      no open finding.
- [x] 3.5 Gate 5: SOLID review by the `solid-reviewer` agent. **Verify:** every finding is reported to
      the human with a recommendation.
- [x] 3.6 Gate 6: documentation review of the full diff by a fresh subagent: comments explain WHY, not
      WHAT. **Verify:** no open finding.
- [x] 3.7 Gate 7: conventions review against `.github/copilot-instructions.md`. **Verify:** no open
      finding.
- [x] 3.8 Gate 8: `.github/skills/code-review/SKILL.md` in full, by a fresh subagent. **Verify:** every
      finding is reported to the human with a recommendation.
- [x] 3.9 Gate 9: skipped, because the change touches no presentation, route, component or style file.
      **Verify:** the list of changed files confirms it.
- [x] 3.10 Gate 10 (Claude Code only): built-in `code-review` at high effort, by a second fresh
      subagent. **Verify:** findings are resolved or decided by the human. (Built-in review not reachable; a
      fresh subagent's general review was accepted instead, 2026-12-21.)
- [x] 3.11 Test quality: `test-quality-auditor` on `DisasterRecord.ts` only; the port is type-only.
      **Verify:** no real gap remains.

## 4. Regression

- [x] 4.1 Run `yarn test:run2` (full suite). **Verify:** no new failures. Any failure is confirmed as
      pre-existing by running it on the base branch, not assumed.

## 5. Roadmap

- [x] 5.1 In `disaster-events-records-refactoring-roadmap.md`: mark 3b done; note in 5b that a malformed
      id gives `NotFoundError` before any query (as HE's port does); note in 3c that the parent-record
      functions need an optional `tx`; in 3a, say that only `create()` follows HE and `rehydrate()`
      follows 3b (design.md D1). **Verify:** `npx prettier --check` passes on the file.

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `opsx:archive` for `ca-de-disaster-record-entity` on this branch before raising the PR to the
  phase branch.
