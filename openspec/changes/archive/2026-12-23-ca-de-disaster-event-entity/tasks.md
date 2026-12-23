# Tasks

Tests are unit tests only. They do not prove tenant scoping: that is tested against a database in 5a.
Test commands:

- group 1: `yarn vitest run app/domains/disaster-events/domain/DisasterEventDates.test.ts`;
- groups 2 and 3: `yarn vitest run app/domains/disaster-events/domain/DisasterEvent.test.ts`.

## 1. Disaster event date rule (TDD)

- [x] 1.1 Red: write `app/domains/disaster-events/domain/DisasterEventDates.test.ts`. **Verify:** the
      group 1 command fails because `DisasterEventDates.ts` does not exist. Cases, from the entity spec's
      date requirements and design.md D2 and D13:
  - `isValidDisasterEventDate` is `true` for `"1883"`, `"9999"`, `"0000"`, `"2024-02-29"`,
    `"1883-08-27"`, `"2026-05"` and `"2026-12"`;
  - it is `false` for `"2026-02-30"`, `"2023-02-29"`, `"2026-9-1"`, `"2026-00"`, `"2026-13"`,
    `" 2026"`, `"2026/05/20"`, `"2026-05-20T00:00"`, `"May 2026"` and `""`;
  - `assertDisasterEventDateFormat` accepts `""`, and throws `ValidationError` with
    "`<field>` must be YYYY, YYYY-MM or YYYY-MM-DD" for a refused value, for each of `startDate` and
    `endDate`;
  - `assertDisasterEventDateOrder` passes `"2026-05"`/`"2026"`, `"2026-05-20"`/`"2026-05"`, equal
    days and equal years, and either date `""`. It passes a malformed date on either side, such as
    `"2026-9-1"`. It throws "startDate must not be later than endDate" for
    `"2026-05-20"`/`"2026-05-19"` and `"2027"`/`"2026"`.
- [x] 1.2 Green: write `app/domains/disaster-events/domain/DisasterEventDates.ts` with the three exported
      functions of design.md D2. Copy `isValidDateFormat` (`app/utils/date.ts:191-213`) unchanged in
      behaviour, and reuse `normalizeFlexibleDateFloor` and `normalizeFlexibleDateCeiling`. **Verify:**
      the group 1 command passes, and the file imports only `ValidationError` and the two normalisers.
      It imports nothing from `app/utils` and does not use `isValidFlexibleDateFormat`.

## 2. DisasterEvent root fields (TDD)

- [x] 2.1 Red: write `app/domains/disaster-events/domain/DisasterEvent.test.ts` with one valid-props
      builder holding all 46 fields and four empty collections (design.md D13). **Verify:** the group
      2–3 command fails because `DisasterEvent.ts` does not exist. Cases, each run against `create` and
      `rehydrate` through `describe.each` unless the spec names one factory:
  - every field given is exposed unchanged (spec "DisasterEvent is built only through create or
    rehydrate");
  - `it.each` over `""`, `"   "`, `null`, `undefined` and `42`, for `id` and for `tenantId`: throws
    `ValidationError` with "`<field>` must not be empty";
  - `createdAt` as `new Date("invalid")`, `null` or a string, and `updatedAt` as `new Date("invalid")`
    or a string: throws with "`<field>` must be a valid Date"; `updatedAt` `null` is accepted;
  - `create` only: `startDate` `"2026-02-30"` throws naming `startDate`; `"2027"` to `"2026"` throws
    the order message; `"2026-05"` to `"2026"`, both dates `""`, and only one of them `""` are accepted
    unchanged;
  - `rehydrate` only: `startDate` `"2026-9-1"`, and `"2024-06"` to `"2024-01-15"`, are accepted
    unchanged;
  - an update rebuilt with `rehydrate` from a stored out-of-order pair, with only `nameNational`
    changed, is not refused (spec "An update applies the date rule only to the dates it sets");
  - the five uuid references as `null`, `undefined` or `""` become `null`; `apiImportId`, `hipTypeId`,
    `startDateLocal` and `endDateLocal` given as `""` stay `""` (design.md D4);
  - an input that also holds `approvalStatus`, `publishedByUserId` and `repairCostsLocalCurrencyCalc`
    leaves no trace of them (compare the serialised entity, not only the getters);
  - changing `nameNational` and calling `setTime` on `createdAt` of the props object afterwards does
    not change the entity; calling `setTime` on the date a getter returned does not change a second
    read;
  - compile-time checks with `@ts-expect-error` in a never-called function, as in
    `DisasterRecord.test.ts`: `new DisasterEvent(...)`, and assigning to `tenantId`.
- [x] 2.2 Green: write `app/domains/disaster-events/domain/DisasterEvent.ts` with the props interface,
      `create()`, `rehydrate()` and the getters, per design.md D2, D3, D4, D6 and D14. Leave the four
      collections typed but not yet checked. **Verify:** the group 2–3 command passes. The file
      imports only `ValidationError` from `~/shared/errors` and `./DisasterEventDates`. It has no
      `implements` clause and no interface method signature (design.md D13).

## 3. DisasterEvent parts (TDD)

- [x] 3.1 Red: add the part cases to `DisasterEvent.test.ts`. **Verify:** the group 2–3 command fails on
      exactly these new cases. Cases, against both factories:
  - a full event with two division ids, one geometry, one attachment and one link is exposed
    unchanged, collections in the given order;
  - `divisionIds`, `geometries`, `attachments` or `links` as `null`, `undefined` or a string: throws
    "`<collection>` must be an array"; `[null]` in `geometries`, `attachments` or `links` throws naming
    the collection;
  - a blank division id; a geometry whose `geometry` has no string `type`; an attachment whose `id`,
    `fileKey`, `fileName` or `fileType` is not a string, or whose `fileSize` is `"10"`, `NaN` or
    `Infinity`; a link whose `id` or `url` is not a string or whose `title` is a number: each throws
    naming the field;
  - an attachment with `fileName` `""` and a link with `title` `null` are accepted (design.md D5);
  - `divisionIds` `["division-1", "division-1"]` throws naming `divisionIds`;
    `["division-1", "division-2"]` is accepted in that order;
  - pushing onto the props object's `divisionIds` after building, or onto the array `links` returns,
    does not change a later read;
  - compile-time check: assigning to `divisionIds` is refused.
- [x] 3.2 Green: add the collection checks, the duplicate-division rule in both factories and the
      array copies in and out, per design.md D1, D3, D5 and D14. **Verify:** the group 2–3 command
      passes.
- [x] 3.3 Refactor: one shared structure-check function both factories call; comments are short WHY
      lines that cite design.md where a rule is not obvious. **Verify:** both test commands still pass.

## 4. IDisasterEventRepository port

- [x] 4.1 Write `app/domains/disaster-events/application/ports/IDisasterEventRepository.ts` with the five
      methods of design.md D7, in that order and with the port spec's signatures, and the
      `DisasterEventUpdateParts` interface (design.md D10). Each doc comment states its contract in a
      line or two:
  - `@throws {NotFoundError}` on `findById`, `update` and `delete`;
  - `tx` is the caller's write transaction;
  - `insert` and `update` resolve the stored event;
  - `insert` writes the `event` row and `delete` leaves it (DEF-075);
  - division ids outside the tenant are not stored;
  - `update` never writes approval or `*_calc` columns, and a `false` part flag leaves that part's
    rows alone.

  Do not write a test file: the port spec's scenarios are first tested in 5a (design.md D13).
  **Verify:** `yarn tsc` reports no errors, and the file's only imports are `import type` lines for
  `DisasterEvent` and `Tx`.

## 5. Quality gates

- [x] 5.1 Gate 1: both test commands pass.
- [x] 5.2 Gate 2: `yarn tsc` reports zero errors, including no unused `@ts-expect-error`.
- [x] 5.3 Gate 3: `yarn format:check` reports none of this change's files. Fix with
      `npx prettier --write <changed files>` only, never a repo-wide `yarn format`.
- [x] 5.4 Gate 4: anti-pattern review against `.github/skills/anti-pattern-check/SKILL.md`. **Verify:**
      no open finding.
- [x] 5.5 Gate 5: SOLID review by the `solid-reviewer` agent. **Verify:** every finding is reported to
      the human with a recommendation.
- [x] 5.6 Gate 6: documentation review of the full diff by a fresh subagent: comments explain WHY, not
      WHAT, compacted where possible. **Verify:** no open finding.
- [x] 5.7 Gate 7: conventions review against `.github/copilot-instructions.md`. **Verify:** no open
      finding.
- [x] 5.8 Gate 8: `.github/skills/code-review/SKILL.md` in full, by a fresh subagent. **Verify:** every
      finding is reported to the human with a recommendation.
- [x] 5.9 Gate 9: skipped, because the change touches no presentation, route, component or style file.
      **Verify:** the list of changed files confirms it.
- [x] 5.10 Gate 10 (Claude Code only): built-in `code-review` at high effort, by a second fresh
      subagent. **Verify:** findings are resolved or decided by the human.
      Note: the built-in command is hidden by the project skill of the same name, so a fresh
      general-purpose subagent ran a correctness, security, type and test review instead (as in 3b,
      3c and 3e). Two should-fix findings and one nit were fixed. The human decided the rest on 2026-12-22/23:
      the document slips and the geometry-title spec line fixed, the remaining nits left as they are.
- [x] 5.11 Test quality: `test-quality-auditor` on `DisasterEvent.ts` and `DisasterEventDates.ts` only;
      the port is type-only and outside Stryker's reach (DEF-041, design.md D13). **Verify:** no real
      gap remains, and any Stryker limitation is noted in design.md, not registered.
      (2026-12-22: `DisasterEvent.ts` 123/123 killed; `DisasterEventDates.ts` 78/86, the 8 survivors
      equivalent: the year range is always true after the `^\d{4}` match.)

## 6. Roadmap

- [x] 6.1 In `_docs/refactoring-plan/disaster-events/disaster-events-records-refactoring-roadmap.md`:
  - **3a:** mark it done.
    - Add `otherId1`–`otherId3` to the field list (`disasterEventTable.ts:59-61`).
    - Replace the port list with the five methods, and name where each moved method and DTO went
      (proposal.md table).
    - Replace "Validation is ported from current behaviour only" with the date rule of design.md D2,
      option B, decided 2026-12-22, and cite DEF-086.
  - **4a-1:** the `validate` named in "Current behaviour" is HE's (`event.ts:528`, only caller `:606`).
    DE's other field rules are per-path parsing, kept by 7a, 7d and 7e (design.md D1).
  - **4a-1:** the hazardous-event tenant check needs a lookup of HE data, not
    `IDisasterEventRepository`. Only the legacy-parent check (G7) uses `existsInTenant`.
  - **4a-1:** build the updated event with `rehydrate()`, never `create()`. Call
    `assertDisasterEventDateFormat` on each date the command sets and `assertDisasterEventDateOrder`
    on the resulting pair, and neither when no date is set (design.md D2, D3).
  - **4a-1:** add `findByIdForUpdate` if the update writes merged values, because an API or CSV update
    is partial today (design.md D7).
  - **4a-1:** adds `DisasterEventDto` if it returns event data. It passes the part flags from the
    command: `true` only when the request carries the attachments or links field (design.md D10).
  - **4b:** adds `findAll` and `countAll` with today's filters, as a list projection that includes the
    approval status, and extends the DTOs for detail and list.
  - **5a:** add this change's port scenarios to its test list:
    - the not-found cases, including a malformed id before any query and a row with no tenant;
    - `existsInTenant`;
    - the `event` row written on insert and kept on delete;
    - the stored event returned by `insert` and `update`;
    - the tenant division filter;
    - `update` leaving creation, approval and `*_calc` columns;
    - the part flags;
    - the four concurrency scenarios;
    - the duplicate import id;
    - a blocked delete.

    Note that 5a's delete, unlike HE's adapter (`DrizzleHazardousEventRepository.server.ts:962`),
    keeps the `event` row. Correct "today: id only" for divisions: the form route already filters by
    tenant (`edit.$id.tsx:297-301`).

  - **7a:** the form takes the domain date rule, change (a) of design.md D2: it starts accepting valid
    mixed-precision ranges. Keep today's error field and message (`endDate`, "End date cannot be
    before start date", `validate.ts:295-299`).
  - **7d:** adds `findIdByApiImportId` (7e reuses it) and decides its empty-id rule. It also decides how
    the per-attachment API reaches the root's attachments: single-row writes, plus the 10 MB total
    that only it checks. Its add, upsert and update take the date rule, change (b): they start
    refusing an end before the start when they set the dates. It still refuses empty dates. DEF-082's
    footprint-wipe fix for the API lands here.
  - **7e:** adds `findExportRows` and `DisasterEventExportRow`, with today's column set and order. CSV
    create and upsert take change (a); CSV update takes change (b). DEF-082's footprint-wipe fix for
    CSV lands here.

  **Verify:** `npx prettier --check` passes on the file.

## 7. Regression

- [x] 7.1 Run `yarn test:run2` (full suite). **Verify:** no new failures. Any failure is confirmed as
      pre-existing by running it on the base branch, not assumed.
      (2026-12-22: 330 files, 6340 passed, 1 todo, 0 failed; baseline 328 / 6012 plus the 328 new tests.)

## Workflow follow-up

- Present the final state to the human and get approval to archive.
- Run `opsx:archive` for `ca-de-disaster-event-entity` on this branch before raising the PR to the
  phase branch.
