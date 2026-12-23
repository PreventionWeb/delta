# Tasks

Unit tests only. They do not prove that the adapter is tenant-scoped or transactional (5d), or that
any use case calls the rules (4e, 4f).

## 1. Event approval rule (TDD)

- [x] 1.1 Red: write `app/domains/disaster-events/domain/EventApprovalRule.test.ts`. **Verify:**
      `yarn vitest run app/domains/disaster-events/domain/EventApprovalRule.test.ts` fails because
      `EventApprovalRule.ts` does not exist. Cases (spec `approval-rules`, design.md D1 to D3):
  - `isApprovedStatus` for `validated` and `published`, and for `Validated`, `PUBLISHED`,
    `" published"`, `""`, `archived` and the three unapproved legacy values;
  - each of the five legacy targets (a `Validated` target was dropped on 2026-12-23: the target type
    now refuses it) against linked statuses `[]`, `[draft]`,
    `[waiting-for-validation, needs-revision]`, `[Validated]`, `[validated]`, `[published]` and
    `[draft, published]`: refused only for an approved target with no approved linked status;
  - the refusal's type, message and whole context (`toStrictEqual`), with no tenant id;
  - frozen input arrays: no error other than the rule's own.
- [x] 1.2 Green: write `EventApprovalRule.ts` per design.md D2 and D3. No `implements` clause, no
      interface method signature and no generic type parameter (D12). **Verify:** the 1.1 command
      passes, and the file imports only `ConflictError` from `~/shared/errors`.
- [x] 1.3 Refactor: keep comments to short WHY lines. **Verify:** the 1.1 command still passes.

## 2. Last-approved-record rule (TDD)

- [x] 2.1 Red: write `app/domains/disaster-events/domain/LastApprovedRecordRule.test.ts`.
      **Verify:** `yarn vitest run app/domains/disaster-events/domain/LastApprovedRecordRule.test.ts`
      fails because `LastApprovedRecordRule.ts` does not exist. Cases (spec `approval-rules`, design.md
      D1, D2 and D4):
  - record status (five legacy values, `Validated`) × linked event status (five legacy values,
    `Published`, `null`) × other records (none, one approved, one unapproved, only the record's own
    entry) × operation (`delete`, and a status change to each of the five legacy targets): refused
    only when record and event are approved, no other approved record exists, and the operation is a
    delete or a change to an unapproved target;
  - `published` to `validated`, and `validated` to `published`, allowed;
  - both refusal messages and their whole contexts (`toStrictEqual`);
  - a `// @ts-expect-error` call passing `{ kind: "unlink" }` (DEF-079 pin). It is a type-level
    check only: put it in a function the test never calls, so its runtime result is not specified;
  - frozen input arrays: no error other than the rule's own.
- [x] 2.2 Green: write `LastApprovedRecordRule.ts`, using `isApprovedStatus` from
      `EventApprovalRule.ts`, with the same D12 limits as 1.2. **Verify:** the 2.1 command passes,
      `yarn tsc` reports no error (so the unlink line is still refused), and the file imports only
      `ConflictError` and `EventApprovalRule.ts`.
- [x] 2.3 Refactor: keep comments to short WHY lines. **Verify:** the 2.1 command still passes.

## 3. IApprovalStateWriter port

- [x] 3.1 Write `app/domains/disaster-events/application/ports/IApprovalStateWriter.ts` with
      `ApprovalEntityType`, `ApprovalTransition` and the four methods of design.md D6 and D7. Each
      method gets a short doc comment with its `@throws {NotFoundError}` contract, and
      `validate-from-form`'s comment names the column it keeps. No test file: 5d tests the port spec's
      scenarios first (D12). **Verify:** `yarn tsc` reports no errors, and the only import is
      `import type` for `Tx`.

## 4. Roadmap

- [x] 4.1 In `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md`,
      make the edits below. **Verify:** each is present, and `npx prettier --check` passes on the
      file.
  - mark 3d done, in the Phase 3 list and its heading;
  - 3d intent text: correct the line ranges to `disaster_record.ts:970-1018` and `:847-895`, and say
    that the second copy (`disasterRecordsDeleteById`) has no production caller (9b removes it);
    correct "validate sets validated by/at" and "return sets needs-revision" to D6's table; correct
    "id-only on the global connection": the edit form's status write already runs on its `tx`, only
    its assignment writes and the detail page's writes use the global connection (D8); correct the
    `setStatus` argument order to D8's;
  - 4f, a "From 3d" note: the transition and row writes for each action (D6); the record rule on
    the detail page's return, or on every DR transition away from approval, with the same result
    (D1); the form's `submit-return` is not modelled, as decided in review (D6); what 4f must check
    before the writer, including that every validator belongs to the tenant, a security fix (D10,
    D14); a decision on unknown validator ids, which the port rejects where today's code skips them
    and still sends the e-mail (D7);
    DEF-085's trigger fires here (D11); add the two reads if 4f comes before 4e (D9);
  - 4e, a "From 3d" note: call `assertNotLastApprovedRecord` with `delete`; add the two reads if 4e
    comes first, and `deleteRejections` to `IApprovalStateWriter` (D9);
  - 4c, a "From 3d" note: delete assignment rows through `deleteValidationAssignments`, and use or add
    `deleteRejections` (D9);
  - 4d: remove 3d from "Depends on" (decided 2026-12-23). 4d's text calls neither rule nor the
    writer, because unlinking stays unguarded (DEF-079);
  - 5d, a "From 3d" note: the adapter writes the stored entity types, also deletes the legacy
    `disaster_record` spelling, checks the owning entity's tenant first (`NotFoundError`), takes
    "now" from the database clock (D6), and implements the D9 reads once added;
  - §10.5 (D8): add it to the "Closes" lines of 7a, 7c and 7d, make 7b's "read and write", and add
    7a and 7d to its row in the security table;
  - the register-rows table: add DEF-085, "Unchanged by 3c and 3d; now also covers the approval
    rules' race; its trigger fires at 4f (D11)", and DEF-086, "3a keeps DE's date rule; one shared
    rule at HE 7f".

## 5. Quality gates

- [x] 5.1 Gate 1: `yarn vitest run app/domains/disaster-events` passes.
- [x] 5.2 Gate 2: `yarn tsc` reports zero errors.
- [x] 5.3 Gate 3: `yarn format:check` reports none of this change's files. Fix with
      `npx prettier --write <changed files>` only, never a repo-wide `yarn format`.
- [x] 5.4 Gate 4: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`.
      **Verify:** no open finding.
- [x] 5.5 Gate 5: SOLID review by the `solid-reviewer` agent. **Verify:** every finding is reported
      to the human with a recommendation.
- [x] 5.6 Gate 6: documentation review of the full diff by a fresh subagent: comments explain WHY,
      not WHAT. **Verify:** no open finding.
- [x] 5.7 Gate 7: conventions review against `.github/copilot-instructions.md`. **Verify:** no open
      finding.
- [x] 5.8 Gate 8: `.github/skills/code-review/SKILL.md` in full, by a fresh subagent. **Verify:**
      every finding is reported to the human with a recommendation.
- [x] 5.9 Gate 9: skipped, because the change touches no presentation, route, component or style
      file. **Verify:** the list of changed files confirms it.
- [x] 5.10 Gate 10 (Claude Code only): built-in `code-review` at high effort, by a second fresh
      subagent. **Verify:** findings are resolved or decided by the human.
      Note: the built-in command is hidden by the project skill of the same name, so a fresh
      general-purpose subagent ran a correctness, security, type and test review instead (as in 3b,
      3c, 3e and 3a). One nit was fixed: the unlink pin now has an exhaustive `never` check.
      The human decided the rest on 2026-12-23: both should-fix findings fixed (target status typed,
      own id matched ignoring case), the listed cleanups applied, the copied test helpers left.
- [x] 5.11 Test quality: `test-quality-auditor` on `EventApprovalRule.ts` and
      `LastApprovedRecordRule.ts` only; the port is type-only and outside Stryker's reach (DEF-041,
      design.md D12). **Verify:** no real gap remains, and any Stryker limitation is noted in
      design.md, not registered.
      Re-run after the review fixes (2026-12-23): 43 of 43 valid mutants killed (EventApprovalRule
      17, LastApprovedRecordRule 26), no survivor or uncovered mutant; 14 compile-error mutants; no
      Stryker crash.

## 6. Regression

- [x] 6.1 Run `yarn test:run2` (full suite). **Verify:** no new failures. Any failure is confirmed as
      pre-existing by running it on the base branch, not assumed.
      Re-run after the review fixes (2026-12-23, `--maxWorkers=4`): 332 files, 6448 passed, 1 todo,
      1 failed. The failure was a 20 s timeout in `countryAccountService.clone.test.ts`; nothing
      outside the changed files imports the two rules or the port, and run alone the file passed (2
      of 2). 6448 passed + 1 failed = 6449 run, against 6454 passed before: 3 added, and 8 removed
      with the `Validated` event target. Clean re-run with nothing else running (2026-12-23), after the
      clone test's time limits were raised to 60 s: 332 files, 6449 passed, 1 todo, 0 failed.

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `opsx:archive` for `ca-de-approval-rules` on this branch before raising the PR to the phase
  branch.
