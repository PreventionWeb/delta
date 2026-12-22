# Tasks

No test is written: the port is type-only (design.md D5). Most of its scenarios are first run by 5b-2 against PGlite; `yarn tsc` covers the compile-time one, and the concurrency one has no planned test.

## 1. IEventCostProjection port

- [x] 1.1 Write `app/domains/disaster-events/application/ports/IEventCostProjection.ts` with
      `recalculateForRecord(disasterRecordId: string, tenantId: string, tx: Tx): Promise<void>` only
      (design.md D1, D2). One doc comment states: the caller passes the transaction of its own write;
      resolves without writing when the record has no linked event; `@throws {NotFoundError}` when no
      record with that id belongs to `tenantId`. **Verify:** `yarn tsc` reports no errors, and the
      file's only import is `import type { Tx } from "~/db.server"`.

## 2. Quality gates

- [x] 2.1 Gate 1: not applicable, because this change adds no test file (design.md D5). **Verify:** the
      list of changed files has no `*.test.ts`.
- [x] 2.2 Gate 2: `yarn tsc` reports zero errors.
- [x] 2.3 Gate 3: `yarn format:check` reports none of this change's files. Fix with
      `npx prettier --write <changed files>` only, never a repo-wide `yarn format`.
- [x] 2.4 Gate 4: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`.
      **Verify:** no open finding.
- [x] 2.5 Gate 5: SOLID review by the `solid-reviewer` agent. **Verify:** every finding is reported to
      the human with a recommendation.
- [x] 2.6 Gate 6: documentation review of the full diff by a fresh subagent: comments explain WHY, not
      WHAT. **Verify:** no open finding.
- [x] 2.7 Gate 7: conventions review against `.github/copilot-instructions.md`. **Verify:** no open
      finding.
- [x] 2.8 Gate 8: `.github/skills/code-review/SKILL.md` in full, by a fresh subagent. **Verify:** every
      finding is reported to the human with a recommendation.
- [x] 2.9 Gate 9: skipped, because the change touches no presentation, route, component or style file.
      **Verify:** the list of changed files confirms it.
- [x] 2.10 Gate 10 (Claude Code only): built-in `code-review` at high effort, by a second fresh
      subagent. **Verify:** findings are resolved or decided by the human. **Note:** the built-in
      command is hidden by the project skill of the same name, so a fresh general-purpose subagent
      ran a correctness, security, type and test review instead, as for 3b and 3c. Its findings
      were decided by the human on 2026-12-22: wording fixed here, 5b-2 test cases and design questions
      added to the roadmap, the id/tenant swap left as is (it fails safe).
- [x] 2.11 Test quality: not applicable, because the only source file is a type-only port.
      **Verify:** the list of changed files confirms it.

## 3. Regression

- [x] 3.1 Run `yarn test:run2` (full suite). **Verify:** no new failures. Any failure is confirmed as
      pre-existing by running it on the base branch, not assumed.

## 4. Spec check

- [x] 4.1 Run `openspec validate ca-de-event-cost-projection-port --strict`. **Verify:** it passes.

## 5. Roadmap and register

- [x] 5.1 In `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md`,
      make the edits below. **Verify:** each is present, and `npx prettier --check` passes on the file.
  - mark 3e done, in the Phase 3 list and in its heading;
  - 3e: the signature becomes `recalculateForRecord(disasterRecordId, tenantId, tx)`, with the rule
    from design.md D2; "adapter (5b)" and "tested in 5b" become 5b-2; add DR create to the triggers
    that do not recalculate (0e table);
  - 5b-2: before calling the calculator, the adapter reads the record by id and tenant through `tx`
    (5b's `findById`) and throws its `NotFoundError` without writing; the sums stay unfiltered
    (design.md D1). Add to its test list: missing, other-tenant and no-tenant records reject with
    `NotFoundError` and write nothing; an unlinked record writes nothing; the totals include a change
    the caller's `tx` has made but not committed;
  - 6a-1 point (6): pass the record id, the session tenant and the transaction;
  - 6a-2: the web save's `upsertRecord` runs the upsert and the recalculation on `dr`, as two separate
    statements (`disaster_record__sectors.ts:674-697`), and the route swallows any error and redirects
    as on success (`edit-sec.$disRecId+/_index.tsx:191`). After the slice both run in one transaction
    and an error surfaces: state this behaviour change, and check the web-form pin
    (`cost-totals.test.ts:85`) against it. A move recalculates both records' events today
    (`disaster_record__sectors.ts:371-373`), so the update use case calls the port twice;
  - 6b-2 and 6d: a move calls the port for both records, as today (`damages.ts:819-821`,
    `disruption.ts:621-623`);
  - 4d: create does not recalculate today; 4d keeps that (decided by the human, design.md Open Questions).
  - 3e and 9b: the `Number()` line is not dead: it adds 0 (0e audit). Say "adds 0" instead of "dead".
- [x] 5.2 Register row for the concurrent recalculation race (design.md D4). **Decision:** the human
      chose not to add one (2026-12-22); D4 records the race.

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `opsx:archive` for `ca-de-event-cost-projection-port` on this branch before raising the PR to the
  phase branch.
