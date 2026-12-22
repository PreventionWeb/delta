# Tasks

Unit tests only. They do not prove that queries are tenant-scoped (5b) or that any route uses the
checks (6a-1 onwards).

## 1. Move the legacy status mapping

- [x] 1.1 Red: move `approvalStatusMapping.test.ts` from
      `app/domains/hazardous-events/application/csv/` to `app/domains/validation-workflow/application/`,
      with its cases unchanged. **Verify:**
      `yarn vitest run app/domains/validation-workflow/application/approvalStatusMapping.test.ts` fails
      because the module does not exist there.
- [x] 1.2 Green: move `approvalStatusMapping.ts` to the same folder and repoint `importRowPolicy.ts`,
      `mapCsvRowToCommand.ts` and `exportRowCells.ts`. Reword only the "D12" comments (design.md D1).
      **Verify:** the 1.1 command passes; `yarn vitest run app/domains/hazardous-events/application/csv`
      and `yarn vitest run HazardousEventsCsv HazardousEventCsv` (its PGlite suites) pass with no test edited;
      the diff of the three HE files shows import lines only.

## 2. IApprovalStateReader port

- [x] 2.1 Write `app/domains/disaster-events/application/ports/IApprovalStateReader.ts` with
      `getRecordApprovalStatus` only, its `@throws {NotFoundError}` contract in one doc comment, and a
      type-only `Tx` import. No test file: 5b runs the port spec's scenarios first. **Verify:**
      `yarn tsc` reports no errors, and the only import is `import type` for `Tx`.

## 3. Parent-record functions (TDD)

- [x] 3.1 Red: write `app/domains/disaster-events/application/parentRecordAccess.test.ts` with fakes of
      the two ports that record their calls. **Verify:**
      `yarn vitest run app/domains/disaster-events/application/parentRecordAccess.test.ts` fails because
      `parentRecordAccess.ts` does not exist. Cases:
  - both functions return the record for its own tenant, and pass on the port's `NotFoundError`
    unchanged for a missing and for another tenant's record;
  - another tenant's published record gives `NotFoundError`, and the status is never read;
  - the readable function returns a published record and never reads the status;
  - the writable function, for each status value in the spec: refuses or returns as stated;
  - the refusal's message and whole context (`toStrictEqual`), with no tenant id in either;
  - the reader rejects with `NotFoundError` after `findById` resolved: the call rejects with it;
  - `tx` reaches every read when given, and `undefined` does when not;
  - a status that becomes locked after it was read: the call resolves, and the next call is refused;
  - two calls started together: both refused when locked, both resolved when not;
  - the role x status table with the `EditData` gate on both sides (design.md D7), plus the expected
    result stated directly for the three roles that hold `EditData`.
- [x] 3.2 Green: write `parentRecordAccess.ts` per design.md D2 to D6. **Verify:** the 3.1 command
      passes, and the file imports nothing from `~/frontend`, `hazardous-events` or a database module
      except the type-only `Tx`.
- [x] 3.3 Refactor: keep comments to short WHY lines. **Verify:** the 3.1 command still passes.

## 4. Quality gates

- [x] 4.1 Gate 1: `yarn vitest run app/domains` passes.
- [x] 4.2 Gate 2: `yarn tsc` reports zero errors.
- [x] 4.3 Gate 3: `yarn format:check` reports none of this change's files. Fix with
      `npx prettier --write <changed files>` only, never a repo-wide `yarn format`.
- [x] 4.4 Gate 4: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`. **Verify:**
      no open finding.
- [x] 4.5 Gate 5: SOLID review by the `solid-reviewer` agent. **Verify:** every finding is reported to
      the human with a recommendation.
- [x] 4.6 Gate 6: documentation review of the full diff by a fresh subagent: comments explain WHY, not
      WHAT. **Verify:** no open finding.
- [x] 4.7 Gate 7: conventions review against `.github/copilot-instructions.md`. **Verify:** no open
      finding.
- [x] 4.8 Gate 8: `.github/skills/code-review/SKILL.md` in full, by a fresh subagent. **Verify:** every
      finding is reported to the human with a recommendation.
- [x] 4.9 Gate 9: skipped, because the change touches no presentation, route, component or style file.
      **Verify:** the list of changed files confirms it.
- [x] 4.10 Gate 10 (Claude Code only): built-in `code-review` at high effort, by a second fresh
      subagent. **Verify:** findings are resolved or decided by the human.
      **Note:** the project skill of the same name hides the built-in one, so a fresh subagent did a
      general correctness, security, type and test review instead, as accepted for 3b. Its two nits were
      decided by the human on 2026-12-22: "D12" removed from the test titles, import order fixed.
- [x] 4.11 Test quality: `test-quality-auditor` on `parentRecordAccess.ts` only; the mapping is moved
      unchanged and the port is type-only. **Verify:** no real gap remains.

## 5. Regression

- [x] 5.1 Run `yarn test:run2` (full suite). **Verify:** no new failures. Any failure is confirmed as
      pre-existing by running it on the base branch, not assumed.
      **Note:** the first run had 2 timeouts, in `countryAccountService.clone.test.ts` and
      `hazardousEventDisasterEventBoundary.test.ts`, which this change does not touch; both passed alone.
      A clean rerun on 2026-12-22 passed: 328 files, 6012 passed, 1 todo, 0 failed.

## 6. Roadmap

- [x] 6.1 In `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md`,
      make the edits below. **Verify:** each is present, and `npx prettier --check` passes on the file.
  - mark 3c done, in the Phase 3 list and in its heading;
  - 3c: correct the parity sentence in the intent text, and "equals today's result for every role"
    above it, to the form in design.md D7 with `EditData` on both sides;
  - 3c: add the optional `tx` to the three signatures;
  - 5b: the reader rejects with the same `NotFoundError` as `findById`, takes `tx`, and reads the
    column `"approvalStatus"`;
  - 6a-2 and 6e: the edit-form loaders use `loadWritableParentRecord`, because they refuse locked
    records today;
  - 6a-1: the sector-relation delete recalculates the event's costs today
    (`edit-sec.$disRecId+/delete.ts`, since `782d6246`), so the slice keeps that, through
    `IEventCostProjection` in the same transaction. Correct point (6) and the "Preserved" line, and add
    3e and 5b-2 to its dependencies;
  - 3e and 5b-2: 6a-1 needs them too. In 3e, correct "the sector-relation delete never recalculates" and
    "every delete" (DEF-070 and DEF-071 cover the record, damages and disruption deletes).
- [x] 6.2 Record the remaining race (design.md D5) as DEF-085 in
      `_docs/refactoring-plan/deferred-items-register.md`. **Verify:** the row exists.

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `opsx:archive` for `ca-de-parent-record-checks` on this branch before raising the PR to the phase
  branch.
