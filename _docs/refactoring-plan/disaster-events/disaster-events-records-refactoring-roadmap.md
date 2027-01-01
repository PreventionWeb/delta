# Disaster Events + Disaster Records Refactoring Roadmap — Clean Architecture Migration (Pass 1)

## Purpose

This is the third domain migration, after the Notices pilot and Hazardous Events (HE). Disaster Events (DE)
and Disaster Records (DR) are planned together: the Herbrand refresh showed they share one consistency
boundary (cost rollup, cross-aggregate approval rules, record linking), so they become one bounded context,
`app/domains/disaster-events/`, with two aggregate roots.

**Pass 1 (2026-11-30):** phase-level plan, provisional intent list, and a coverage table that maps every
user operation, security gap, register row and aggregate to a phase. Pass 2 adds the per-intent breakdown
(branch, `/openspec-propose` text, files touched, test tier). Planning only — no execution until approved.

**Pass 2, round 1 (2026-11-30):** full intent detail for Phase 0-early, Phase 1 (incl. 1b) and the early security
track (3b, 3c, 3e, 5b, 5b-2, 6a-1, 6b-1, 6a-2, 6b-2). Every other intent is still a one-liner (🧱) and
gets the same detail in later rounds.

**Pass 2, round 2 (2026-12-01):** Phase 0 tracks 0a–0g, 3a, 3d, 4a-1..4a-3 (4a split three ways),
4b–4f, 5a, 5c, 5d. Grounded in two code fact-finding passes over the DE and DR / approval surface,
spot-checked against the code. Four new security findings (G21–G24) added to the must-fix table and
confirmed in scope (2026-12-01). Round 3 (2026-12-01) detailed 6c–6i, Phase 7 and Phase 9; Phase 8 has a provisional split, gated on prototypes.

Inputs, all on this branch:

| Step                          | Document                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1. Inventory                  | [disaster-events-records-current-state-inventory.md](disaster-events-records-current-state-inventory.md)                 |
| 2. Herbrand refresh           | `system.hb.yaml` + `processes/disaster-events/**`, `processes/disaster-record/**` on `docs/behaviour-analysis-3`         |
| 3. Bounded context + security | [disaster-events-records-bounded-context.md](disaster-events-records-bounded-context.md)                                 |
| 4. Schema and aggregate map   | [disaster-events-er-diagram.md](../../database/disaster-events/disaster-events-er-diagram.md)                            |
| Behaviour gaps                | [deferred-items-register.md](../deferred-items-register.md) DEF-046, DEF-047, DEF-069..079                               |
| Cost-rollup ideas             | [proposed-solutions/2026-08-21-extract-disaster-event-cost-rollup-service/](proposed-solutions/) (re-homed into Phase 3) |

Shared infrastructure already on `dev` and reused as-is: NestJS bootstrap, `DomainError`, `ILogger` and
request context, i18n, `domains/shared/attachments/`, `domains/shared/audit-log/`, the unit-of-work
(`ITransactionRunner`, HE 5k). `domains/event-causality/` needs a DE-side port extension (5c).
`domains/validation-workflow/` is not used for DE/DR approval yet (decision 6).

---

## Reading this document

| Symbol                   | Meaning                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| 🔷 **OpenSpec Intent**   | Invoke `/openspec-propose "<text>"` to generate spec artifacts; implement via `/openspec-apply-change` |
| ⬜ **Non-OpenSpec task** | Mechanical / unambiguous; create files, write tests, or run commands directly                          |
| 🏁 **Phase gate**        | Explicit "done" criteria before the next phase begins                                                  |
| 🧱 **Stubbed**           | Not yet detailed — Pass 2 fills it in                                                                  |

**Branching (HE's model, from Phase 3 on; decided 2026-12-21).** Each phase has one branch from `dev`,
`feature/de-ca-phase<N>`. Each intent has its own branch from the phase branch,
`feature/ca-de-<intent-slug>`, and its PR targets the phase branch, small enough for one reviewer (HE
lesson: 6d-1 was too big). The phase branch merges to `dev` when the phase is complete, and is kept
current by rebasing on `dev`, never by merging `dev` into it.

---

## Decisions shaping this plan (2026-11-30)

1. **Hybrid phase shape (deviation from HE).** The two roots and the shared domain services go
   layer by layer (domain → use cases → repositories) like HE. Each of the ten child aggregates is then
   one vertical slice (entity → use case → repository → route/API/CSV adapter). HE's pure layer phasing
   would put ten aggregates in each layer intent, which is too big.
2. **Security fixes land in the CA slice that replaces each route, not as legacy hotfixes.** This
   includes G13 (sector-relation delete wipes breakdown rows across all tenants) and §10.2 (cross-tenant
   CSV export), which are live in production. **Consequence:** those slices come first in Phase 6, and
   Phase 6 cannot wait for a UI rebuild — see decision 4. **Update 2026-12-17:** G13 and §10.2 (and
   §10.3, G18–G21) were fixed on `dev` by the 2026-11-27 tenant-scoping commits before any slice
   started; the slices keep those fixes (see the status column in the bounded-context doc).
3. **Same behaviour, no schema change.** Phase 2 (schema) and Phase M (data migration) are empty. The
   behaviour gaps DEF-069..079 are characterized and preserved, and listed as post-cutover candidates.
   Exception: non-atomic writes (DEF-069, DEF-074, DEF-078) become atomic for free when a use case runs
   under the unit-of-work; each intent states whether it does.
4. **Slices replace the server side in place and keep the legacy UI (deviation from HE; confirmed
   2026-11-30).** DE/DR slices repoint the existing route's `loader`/`action`, the JSON API and CSV onto
   the new use cases; the legacy PrimeReact/`formScreen` UI stays until Phase 8. The fix reaches
   production when the slice merges.
   - **Why HE used a hidden path:** HE had large schema changes. Building behind a hidden route and
     enabling it once at the end kept the impact area small and limited the testing each change needed.
   - **Why DE/DR differ:** no schema change, and security fixes must reach production per slice.
   - **What we give up:** every merge changes live behaviour, so the HE safety net is gone. Phase 0
     characterization tests are the replacement, and every slice must keep them green and stay small.
   - **Fallback:** if a slice is too big to swap safely in one step, it uses a hidden path the way HE did.
     The likely case is 7a (DE compose, a 2,074-line edit route). Pass 2 decides this per intent.
5. **Prototypes don't exist yet.** The UI rebuild on the unified design system (Phase 8) is gated on
   prototypes from delta-feature-prototypes. The design team produces them; the roadmap owner gets them
   cleared before any Phase 8 UI work starts.
6. **Approval state stays in the legacy columns, behind a port (decided 2026-11-30).** HE's CA code
   stores approval in `workflow_instance` (validation-workflow), and that needed a Phase M backfill. DE
   and DR keep their own `approvalStatus` / submitted / validated / published columns and
   `entity_validation_*`, reached through an approval-state port with a legacy adapter. No backfill, so
   Phase M stays empty. Moving to `workflow_instance` (which pulls in DEF-049 / DEF-052 / DEF-053) is a
   later, separate change: the port makes it an adapter swap.
7. **Early security track: dropped (2026-12-17).** Decided 2026-11-30 so that 6a-1 (G13) and 6b-1
   (§10.2) could ship right after 3b, 3c and 5b. Both gaps were already fixed on `dev` on 2026-11-27
   (`782d6246`, `bfd39fad`), so the phases run in their normal order. 0-early stays as the first
   characterization branch.
8. **API writes use a status-only lock (decided 2026-11-30).** API keys carry no role, so for API
   writes the record is locked when its status is waiting-for-validation, validated or published — the
   same result every non-viewer role gets today. After the 3c research this is simply the domain
   lock rule every caller uses; web routes add the `EditData` role gate at the edge, as today.
   Behaviour change for external API clients: writes to locked records are refused (G15), where
   today they succeed.
9. **`resolveTenantId` moves to `app/shared/` (decided 2026-11-30)** instead of being copied into DE
   (task 1b).
10. **Approval lock is a status-only domain rule (3c approved 2026-12-01),** separate from the
    `EditData` role gate at the route edge. HE gets the same split first: HE roadmap intent **6n**
    (enforce the status-only edit lock inside `UpdateHazardousEventUseCase`) runs after this planning
    is done and **before DE/DR refactoring starts** (prerequisite below).
11. **API deletes use a status-only rule (decided 2026-12-01).** An API key has no role, so an API
    delete of a waiting-for-validation, validated or published record is refused; draft and
    needs-revision records can be deleted. Web deletes keep the role-based delete rule (admin and
    data-validator in any status). Applies to DR record delete (4e, G24) and to HE 6f's `DELETE`.
12. **7a ships behind a server-side switch (decided 2026-12-01).** The new DE form action starts
    switched off (legacy action serves requests), is turned on once the 0b suite passes on both,
    and the switch is removed in 9b.
13. **The approval workflow step runs after the save commits (decided 2026-12-01),** following HE
    6c, for both DE (7a) and DR (7c). A failed workflow step leaves the saved record and shows HE's
    flash message; today it rolls the save back.
14. **CSV files that set `approvalStatus` are rejected (decided 2026-12-01)** (7e, G23): status
    changes only through the approval workflow.

### Acceptance criteria every intent must meet

- Tenant always comes from the session (web) or API key (API), never from the request body.
- Routes and the API exchange DTOs only; no Drizzle rows or domain entities leave the use-case layer.
- No client-supplied file paths or record paths.
- Every child write and read goes through the shared **parent-record checks** (3c: parent exists in
  the session tenant and, for writes, is not approval-locked), run inside the use case so web, API and
  CSV all hit them. Role permission (`EditData`) stays at the route edge, as in HE.
- Mutations use POST actions only; no deletes in loaders.
- Errors surface; no swallowed `catch`.
- **Patterns come from HE, never from Notices.** HE's implementation is the reference for structure,
  naming, ports, errors and tests. Notices was the pilot and will be discarded: don't copy its
  patterns where they differ from HE, and don't change it. If something has no HE precedent,
  research industry best practice first and cite the sources in the intent's `design.md` before
  implementing. If an HE pattern itself looks wrong, raise it for discussion rather than copying or
  deviating silently.

---

## Three invariants (carried over from HE)

1. **Characterization-first.** Current behaviour, quirks included, is pinned by tests before the code
   behind it moves. The Herbrand refresh replaces HE's Phase 0 _audit_; it does not replace the _tests_.
   Security gaps get a test that documents today's insecure behaviour; the fixing slice flips it.
2. **Expand-only.** No schema change is planned. If a slice finds it truly needs one, it is additive
   only, and drops wait for Phase 9. Old and new code write the same tables during the transition, so
   a repointed route must keep every side effect its legacy handler had (cost recalc, audit log, files).
3. **DB constraints are defence-in-depth.** Every rule has its domain-layer check even where an FK or
   CHECK already exists (for example the `event_causality` exclusivity CHECKs).

---

## Non-goals

- Schema redesign: attachment-table consolidation (DEF-013), unifying DE's normalized attachments with
  DR's JSONB `attachments`, dropping the `event` supertype row or legacy `disaster_event.disaster_event_id`
  column (G10, G11). All deferred, decided 2026-11-30.
- Fixing the behaviour gaps DEF-070..073, DEF-075..077, DEF-079 (see decision 3). DEF-073 and DEF-077
  carry open PM questions; they do not block this refactor, which keeps today's behaviour either way.
  A PM decision becomes its own change after cutover (or before, as a separate intent, if PM asks).
- Analytics rewrites. Analytics models read DE/DR tables directly; the tables don't change, so analytics
  keeps working. Characterize the reads in Phase 0; no migration here.
- HIP crosswalk retirement (DEF-055) and shared taxonomy extraction (DEF-011): DE/DR keep the legacy HIP
  columns because there is no schema change.
- Reusing the React Aria POC on `docs/behaviour-analysis-2` or the stale `origin/disaster-event-form-split`
  branch.
- Re-modelling the Herbrand decisions: the model was refreshed and confirmed 2026-11-28.

---

## Prerequisite — HE 6n before any DE/DR execution

[HE roadmap 6n](../hazardous-events/hazardous-events-refactoring-roadmap.md) (status-only edit lock
in validation-workflow's domain, enforced inside `UpdateHazardousEventUseCase`) merges after DE/DR
planning is complete and before 0-early starts, so DE/DR's 3c follows a pattern HE already uses.

**Must-fix tests before DE/DR execution starts (carried from HE 6n, 2026-12-04).** Fixed on
`fix/test-suite-baseline` (2026-12-10), except where noted:

- `yarn test:run2` (307/307 files green after the fixes):
  - `UnifiedSinglePortServer`: it boots the whole app, whose Vite-loaded pages open their own
    database connection that the PGlite mock can't reach. Moved to `tests/integration-realdb/`
    with a 60 s setup hook and a proper teardown. Passes 3/3 under the self-provisioning real-DB
    tier (prerequisite below); its catch-all test timeout went from 20 s to 60 s because a fresh
    database runs the translation import alongside the first cold SSR request.
  - `settingsService.languagePersistence` (`zh`): the test predated #815's default language list.
    Now pins `zh` rejected by default and accepted when `SUPPORTED_LANGUAGES` lists it.
  - `checkDesignSystem` (prototype-evidence paths): expected values now built with `path.resolve`,
    so they hold on Windows.
  - Full-run timeouts: `access-management.dom` and `api-keys.dom` dialog tests raised to 15 s,
    `HazardousEventDivisionListDialog.dom` first mount to 30 s. `system-settings.dom`,
    `countryAccountService.clone` and `HttpServerBootstrap` passed in both runs.
- `yarn test:e2e tests/e2e/hazardous-events` (58/59 green after the fixes):
  - Cold start: `webServer` now waits for port 4000, and `global.setup.ts` loads the login page
    once so Vite's dependency re-bundle and reload happen before the first test.
  - `he-preview.spec.ts` viewer list test: now pins 6h's rule, that a data viewer does not see the
    event with no workflow row.
  - `he-preview-error-boundary.spec.ts` not-found tests: `login()` now waits for the post-login
    page to settle, so React Router's `/__manifest` fetch is no longer aborted.
  - **Fixed 2026-12-28 (both were test timing, not app bugs):** `he-preview-filters.spec.ts` "Clear
    resets every filter field's displayed value" clicked a "Specific hazard" option while React Aria
    still hid the list, which it does for 0.6 s on touch-screen machines. The error-boundary
    copy-button test clicked before the page had hydrated.

**✅ Prerequisite — real-DB tier provisions its own database (2026-12-10, before 0-early).**
Implemented in OpenSpec change `test-realdb-self-provisioning` (archived as
`openspec/changes/archive/2026-12-14-test-realdb-self-provisioning/`, merged to `dev`).
`test:run3` now needs Docker, or an existing server named by `REALDB_TEST_DATABASE_URL` in the
shell or CI job (OpenSpec change `test-realdb-external-database`). With Docker it reuses or starts
the dedicated `docker-compose.realdb-test.yml` service (pinned to `docker-compose.yml`'s PostGIS
image). In both modes it creates the test database if missing,
runs the real migrations and cleans up only what the run created. See
`_docs/code-structure/testing.md`. Before this, it needed a pre-existing database reached through a
Linux socket (`.env.test`), so it could not run on Windows, and 0-early's pins live in that tier.
Baseline (2026-12-14, Windows and Linux/WSL2 alike): 28 of 39 files pass, 37 of 231 tests fail.
All failures are legacy route assertions in 10 files, plus the fully commented-out
`disaster-event/delete.$id.test.ts`; none are caused by provisioning. **Decided (2026-12-11):**
0-early starts by settling each of these 37 against current behaviour (update the test, or flag
the behaviour), before adding new pins. **Done 2026-12-17** (`d74b5985`): `test:run3` is green.

## Phase 0 — Characterization tests + verification ✅ (complete 2026-12-18)

Two branches instead of HE's one (decided with the early track, decision 7, and kept after it was
dropped):

- **0-early** (detailed below): the legacy real-DB failures plus the pins revised by the 2026-12-17
  audit. Merges first.
- **0a–0g** (`test/de-dr-characterization`): everything else, in the table after 0-early. One branch,
  tightly sequential (HE precedent). 🧱 Detailed in the next Pass 2 round.

Test tiers as named in `.github/copilot-instructions.md`: unit + PGlite integration (`yarn test:run2`),
real-DB integration (`yarn test:run3`), E2E (`yarn test:e2e`). No new `node:test` files.

### ✅ 0-early — Legacy real-DB failures + revised pins

**Branch:** `test/de-dr-characterization-early` (from `dev`). Merges before 0a–0g.

**Revised 2026-12-17.** The 2026-11-30 pins recorded the sector-relation delete, sector-relation
save and breakdown read-side gaps as current behaviour. An audit of `dev` on 2026-12-17 found them
already fixed and tested by the 2026-11-27 tenant-scoping commits (status column in the
bounded-context doc). The pins now record the fixed behaviour where no test covers it yet, and the
gaps that remain.

**Step 1 — settle the 37 legacy real-DB failures (done 2026-12-17, `d74b5985`).** Four causes, none
a security gap: the edit-lock fixtures defaulted to `published` (15); a tenant mismatch returns 403,
not 401 (5); `formSave` swallows the update 404 (6, DEF-047, plus a check that the other tenant's row
is unchanged); settings/assets drift (11). The fully commented-out `disaster-event/delete.$id.test.ts`
got an `it.todo` pointing to 0a.

**Pins (current behaviour; insecure parts labelled, the fixing intent flips them):**

1. **Sector-relation delete:** only what `tests/integration/routes/tenant-and-projection-boundaries.test.ts`
   doesn't cover: 403 on a locked record, 404 for a relation of another record (the relation
   survives), totals recalculated after the delete.
2. **Sector-relation save:** no new pin. G19, G20 and the record-ownership checks are covered by the
   boundaries test.
3. **Breakdown read side:** the API `list.ts` routes for damages, losses, disruption and sector
   relations return only the API key tenant's rows. CSV export and `_index` are covered by the
   boundaries test.
4. **Cost triggers:** exact `*_calc` totals on the linked event after sector-relation create, update
   and delete, and damages create and update. Sector relations are pinned on both paths: the web
   form saves through `upsertRecord` (on `dr`, no transaction, errors swallowed) and the API
   through the model functions. Damages and disruption deletes leave the totals stale (DEF-071).
   Not pinned: the recalculation after a disaster-record update (`models/disaster_record.ts`).
5. **Lock-rule parity table** (unit): `canEditDataCollectionRecord` over every role × approval status.
   3c ports this rule and tests against the same table.
6. **G15, damages:** damages create and update on a published record succeed today (insecure; 6b-2
   flips it).

**Files touched (all new):**

- `tests/integration-realdb/routes/disaster-record/sector-relations/{delete.test.ts,test-helpers.ts}` (item 1)
- `tests/integration-realdb/routes/api/list-tenant-scoping.test.ts` (item 3)
- `tests/integration-realdb/routes/disaster-record/cost-totals.test.ts` (item 4)
- `tests/unit/frontend/user/canEditDataCollectionRecord.test.ts` (item 5)
- `tests/integration-realdb/routes/disaster-record/damages/edit-lock.test.ts` (item 6)

**Test tier:** real-DB integration + unit.

### ✅ 0a–0g — Remaining characterization

**Branch:** `test/de-dr-characterization` (from `dev`, after 0-early merges). One branch, one commit
per track (HE Phase 0 precedent). Items already pinned by 0-early are skipped. **Revised 2026-12-18**
against the 2026-12-17 audit (status column in the bounded-context doc): gaps already fixed on `dev`
are pinned as their fixed behaviour, gaps still open as current behaviour, labelled insecure. Existing coverage is
thin: `tests/integration-realdb/routes/disaster-event/delete.$id.test.ts` is entirely commented out,
and nothing tests the DE/DR edit actions (POST), DR↔DE re-link, the DR API or CSV tenant behaviour.

**0a — DE core** (`models/event.ts` L1816–2414; `disaster-event+/{edit.$id,delete.$id,$id,_layout}.tsx`)

- Create inserts an empty `event` row, then `disaster_event`, then rewrites geom/division; `logAudit`
  is not awaited and only runs when `createdByUserId` is set. Update checks the old row and the HE by
  tenant; `oldValues` in the audit row is only `{id}`. The API update path writes no audit row.
- HE link: a foreign-tenant HE is refused (pinned already by DEF-004 tests; keep).
- Legacy parent `disaster_event.disaster_event_id` accepts another tenant's event via form, API and
  CSV (**G7**, confirmed open by the audit; pin as current, labelled insecure).
- Delete (`DeleteDisasterEvent` permission): one transaction removes validation assignment and
  rejection rows, unlinks this tenant's DRs, deletes the DE; files removed after commit; the `event`
  row stays (DEF-075); no approval guard (DEF-077); an event named as another's legacy parent fails
  on the no-action FK with a generic 500 (DEF-076, verify). Child tables cascade, incl.
  `event_causality`.
- Detail: public users need a published record; without a session tenant cookie the route redirects
  (302) to `select-instance` (0a: the 401 branch is only reachable with auth stubbed);
  child reads are by DE id after the tenant check. List: login + `ViewDisasterEvents`; users without
  `EditDisasterEvent` see only validated/published; tenant-scoped pagination; filters
  (name, organization, status, HIP, my records, pending my action).
- Edit loader blocks locked records (L1914); **the action does not** (G15, pinned as current).

**0b — DE compose and sub-entities** (`edit.$id.tsx` action L429–1810)

- Save order: HE tenant guard → footprint → DE create/update → declarations → responses →
  assessments (+ sectors) → attachments → links → HE causality → DE↔DE causality → DR links →
  approval workflow. Declarations, responses, assessments and links are delete-all-and-recreate.
- DE↔DE causality: selected DE ids are not tenant-checked (G6 / DEF-046); a cycle returns `{ok:false}`
  after steps 4–9 ran, and `formSave` **commits** them (DEF-047).
- Attachment files are saved/deleted inside the transaction callback; rollback doesn't restore them
  (DEF-074).
- DR linking calls `disasterRecordsUpdate` per selected record (tenant-checked) and recalculates only
  the new event's costs.
- JSON sub-resource APIs (assessments, declarations, responses, attachments): parent tenant check via
  `existsByIdAndCountryAccountsId`; attachment API deletes the file before the row, no transaction.
- Carried over from 0a (needs lookup-table or division fixtures): the save's division-row rewrite,
  and the cascade of response, assessment, declaration and division rows when a DE is deleted.

**0c — DR core + approval** (`models/disaster_record.ts`; `disaster-record+/{edit.$id,delete.$id,$id}.tsx`;
`services/*`)

- Create: date-pair and HIP-triplet validation, HIP lookups, DE same-tenant check. Update: record and
  DE tenant-checked; `""` event id unlinks; only the new event's costs recalculate (DEF-072).
- Edit loader lock (L176); **action has none** (G15). `postProcess` writes the JSONB `attachments`
  after commit by id only.
- Delete: `EditData` only, **no delete rule** (G24, below); last-approved guard runs on `dr` before
  the transaction; children deleted in order; human effects outside the transaction (DEF-069).
- Approval: `handleApprovalWorkflowService` transitions (submit-validation / draft / validate /
  publish / return), assignment rows written on `dr` outside the transaction, emails before commit;
  detail-page `processApprovalStatusActionService`: **no role check** (G22, below); DE validate/publish
  needs an approved same-tenant DR (two copies of the rule); DR last-approved guard on status change;
  return with an empty comment changes the status and then fails.
- `approvalStatus` is a plain field in `fieldsDefCommon` / `fieldsDefApi` (**G23**, confirmed open: the
  web form only stops a data-collector setting `published`; the JSON API and CSV have no guard).

**0d — Remaining DR children:** non-economic losses (incl. G14 GET delete), human effects
(load / save / clear / delete-all; DEF-078 per-table transactions and ignored `{ok:false}`;
category presence outside any transaction), human-effects config.

**0e — Cost projection (rest):** 0-early item 4 already pins sector-relation create / update / delete,
damages create / update and the stale totals after damages / disruption delete (DEF-071). Remaining:
DR create, DR update (it recalculates, `models/disaster_record.ts`), re-link / unlink (DEF-072), DR
delete (DEF-070), disruption update; draft records counted (DEF-073). Losses never affect the totals
(the calculator reads damages, disruption and sector relations only); pin that.

**0f — CSV, API and cross-cutting:** DE / DR CSV import upsert matches import ids within the session
tenant only (§10.6, fixed `2c1e359a`; pin the fix); CSV create takes the tenant from the session, not
the file's `countryAccountsId` column (G21, fixed `2c1e359a`; pin the fix); DR API add / update /
upsert / delete; `api+/spatial-footprint-geojson.ts` (0f: not dead and tenant-scoped, but every
complete request fails on a dropped column — see the 0g findings); `countryAccountService` clone / delete; analytics reads; HE's
`countReferencingDisasterEvents`; file viewer (debug logging removed, `182494ff`) and the legacy
picker's `postMessage(…, "*")` (§10.8, still open; pin as current). Carried over from 0a: an API or CSV
DE update that sends no footprint (the web/model update deletes the existing geometry), and the
audit row on the API upsert's update branch (it calls `disasterEventUpdate`, not the update route's
function).

**0g — Verify and synthesise:** DEF-076, §10.7 (only published records visible publicly, never
drafts), dead `models/event/` (DEF-001) and legacy `DisasterEventForm` function. G7, G21, G23 and G18 (losses / disruption create) were settled by the
2026-12-17 audit. Findings doc like HE's `hazardous-events-phase0-audit-findings.md`. Findings from
0a to record there:

- **Test setup:** importing `tests/integration-realdb/test-helpers.ts` turns on its pass-through auth
  and `logAudit` mocks for the whole test file, even without `setupSessionMocks`. Existing route tests
  that import it never exercise the real permission and tenant checks (e.g. `$id.test.ts`'s 401 test
  only reaches the loader's own branch). The 0a files use their own mock-free fixtures.
- **DE delete with another tenant's record linked:** the delete unlinks only this tenant's records,
  so a linked record from another tenant blocks it on the FK (same failure as DEF-076).
- **Dead or duplicate DE code:** `disasterEventDelete` in `models/event.ts` has no callers (and would
  delete the `event` row); `models/event/disaster_event_create_update.ts` is a diverging copy
  (DEF-001).

**Register review (decided 2026-12-18):** 0g also reviews every row of the
[deferred-items register](../deferred-items-register.md) against today's code. Fixed rows are deleted
(closing means deletion); each open row gets a named DE/DR intent after Phase 0, another domain's
owner, or "backlog, no plan". Read-only table first, reviewed with the user, then one docs commit.

Findings from 0b to record there:

- **An omitted field wipes data (DEF-082):** the DE edit action reads every sub-entity and link field
  with a `"[]"` default, so a request that leaves out the declarations, responses, assessments,
  record-link or causal-link fields deletes those rows. Only links and attachments survive.
- **G6 extended:** a cycle through another tenant's event is accepted, because the cycle check only
  looks at this tenant's events.
- **One foreign DR fails the whole save** ("Failed to link disaster record …"), rather than being
  skipped.
- **Unlinking a record leaves the event's totals stale** (another form of DEF-072).
- **GET lists of responses, assessments and declarations for a foreign event return 200 with `[]`**;
  only the DE attachments list returns 404.
- **Deleting a response, assessment or declaration leaves its attachment files on disk:** the
  attachment rows cascade, but nothing removes the files.
- **Replacing assessment sectors with an unknown sector id loses data:** the PUT deletes the existing
  sectors, then fails on the FK with a raw error; with no transaction, the old sectors stay deleted.
- **The three nested attachment modules (responses, assessments, declarations) are near-identical
  copies.**

Findings from 0c to record there:

- **Approval role checks differ by path (G22):** `submit-publish` through the edit form is admin-only
  (role read from the DB); the detail-page action has no role check at all.
- **API delete has no role at all:** any key of the tenant deletes a published record (G24); the web
  route at least needs `EditData`.
- **A data-collector setting `published` gets a 500:** the check throws a raw `Error` before the
  save, not a form error (G23).
- **A DR save without the attachments field overwrites the JSONB `attachments` with `[]`** (the
  DEF-082 pattern on DR).
- **DR validation has no linked-event rule:** only the DE side checks for an approved record.
- **`postProcess` creates an empty `disaster-record/<id>/` upload folder on every save,** even with
  no attachments.

Findings from 0d to record there:

- **Non-economic losses lock is web-only (G15):** the web routes refuse locked records, but the API
  add, update and upsert write to them.
- **Non-economic-losses GET delete (G14):** an unknown or foreign row id throws "Id is invalid" (500),
  so the route's `else → 404` branch is unreachable.
- **Human-effects presence flag is always `true` after a save that changes data:** the loop reads
  array rows by field name and never finds a value; its comment says the opposite.
- **Schema drift:** `categories.name_old` is NOT NULL in the database but absent from the Drizzle
  schema (migration `20260109060059`, drop commented out), so a Drizzle insert into `categories`
  fails.
- **Two existing human-effects save tests test nothing** (`human-effects/save.test.ts` "should handle
  updates" / "should handle deletes" send `data: {}`).
- **Status codes differ:** the human-effects `_index` loader returns 401 for a foreign record; every
  other DR child route returns 404.
- **Shared test cleanup gap:** `deleteDisasterRecordChildren` doesn't delete `noneco_losses`,
  `human_dsg` or the five human-effects data tables.

Findings from 0e to record there:

- **DR create never recalculates:** a newly linked record only reaches the event's totals when
  something later changes on it or its children.
- **The calculator has no tenant filter:** a record of another tenant pointing at the event would be
  counted. The models refuse such a link, so it is not reachable through them today.
- **For the register review:** disruption update does recalculate (the 0e bullet once mislabelled it
  DEF-070, which is "DR delete does not recalculate", confirmed); DEF-072's "(DR form, DE form and
  API)" overstates the API, which cannot unlink, only move a record to another event.
- **The calculator's comment is wrong:** it says `Number()` "produces NaN"; it returns 0, so no totals
  are affected.

Findings from 0f to record there:

- **Live bug: the spatial-footprint map loader fails on every call.** `api+/spatial-footprint-geojson.ts`
  is called by `app/components/SpatialFootprintsMapViewer.tsx` (lazy loader) and filters by tenant,
  but every complete request fails with `column "spatial_footprint" does not exist` (500). The PGlite
  cross-tenant pin for it in `tenant-and-projection-boundaries.test.ts` passes only because the
  PGlite test schema likely still has the dropped column (unverified).
- **§10.7: public analytics counts validated records**, not only published ones (drafts excluded).
- **Draft-event attachments are readable anonymously** on public tenants: the DE file viewer serves
  any file in the tenant's folder to an anonymous visitor who knows the file name, with no check of
  the owning event's status.
- **Tenant clone is partial:** it copies events, records, record links and disruptions, but not a
  DE's responses, geometry, assessments, declarations or divisions.
- **Tenant delete leaves shared `event` rows behind** (like DEF-075), and fails on the FK if another
  tenant's record links to one of its events (same root as the 0a cross-tenant finding).
- **DE footprint wipe also applies through the API, CSV and the API upsert's update branch**; that
  branch also writes no audit row.
- **Status codes differ:** the analytics page returns 403 for another tenant's event; the sector
  analytics route returns 404.

**Files touched:** new test files beside the existing ones under
`tests/integration-realdb/routes/{disaster-event,disaster-record}/`, `tests/integration/db/models/`,
`tests/unit/services/`. No production code. (The commented-out DE delete test was replaced in 0a.)

**Test tier:** real-DB integration (routes), PGlite integration (models / services), unit.

🏁 **Gate:** every row in the coverage table below has a pinning test or an explicit "not testable, why".
**Gate passed (2026-12-18):** every user operation in the coverage table names its pinning tests,
and every security item its pins (findings doc). `yarn test:run3` 74 files / 645 tests (after the independent review),
`yarn test:run2` 326 files / 5772 tests (+1 todo), all green. Findings, decisions and the register
review: `disaster-events-records-phase0-audit-findings.md`.
0-early's own gate: Step 1 done and items 1–6 above pinned and green on `dev`.

---

## Phase 1 — CA scaffold

### ✅ 1 — Directory scaffold

**Branch:** `feature/ca-de-scaffold`

```
app/domains/disaster-events/
  domain/
  application/
    dto/
    ports/
    use-cases/
    csv/
  infrastructure/
  presentation/
    web/
    guards/
```

`.gitkeep` files only, same as HE's scaffold. ADR-009 per-context nesting. No NestJS module yet: an
empty module has nothing to wire, so `DisasterEventsModule` arrives with 5b. DE and DR are not
registered in `validation-workflow` (decision 6). Independent of Phase 0, so it can run in parallel.

### ✅ 1b — Lift `resolveTenantId` to `app/shared/`

**Branch:** `refactor/shared-resolve-tenant-id`

**Must merge before:** 6a-1 / 6b-1 (the first DE routes that need it).

Move `app/domains/hazardous-events/presentation/web/resolveTenantId.server.ts` and its test to
`app/shared/presentation/resolveTenantId.server.ts` (new folder, matching `app/shared/`'s per-concern
folders). Repoint every HE importer: `requestAuthorizationGuards.server.ts`,
`requireViewDataPermission.server.ts`, and the nine `_authenticated+/he-preview+/` routes. No behaviour
change. Notices' identical copy is left alone: Notices is the pilot and will be discarded (decided
2026-11-30).

**Test tier:** the moved unit test; `tsc`; existing HE route tests stay green.

---

## Phase 2 — Schema: none

No schema change (decision 3). Kept as a heading so the absence is deliberate, not missed.

## Phase M — Data migration: none

No backfill: approval stays in the legacy columns (decision 6). ⬜ Confirm with the Phase M owner that
nothing in their workstream depends on DE/DR.

---

## Phase 3 — Shared domain core

Layer-phased (decision 1). Order: 3b, 3c, 3e, 3a, 3d. 3a and 3b don't depend on each other; 3b goes
first because it is small, unblocks 3c (the checks every child slice uses) and settles the entity and
port conventions before the much larger 3a.

Provisional intents:

- ✅ 3a — `DisasterEvent` root entity + repository port (root fields, `*_override` costs, divisions,
  geometry, attachments, links; detailed below). Causal links come with 4a-2 and 5c
- ✅ 3b — `DisasterRecord` root entity + repository port, light version (detailed below). Full fields
  and validation come with 4d
- ✅ 3c — Parent-record checks: domain approval lock + tenant-scoped parent load + approval-state read
  port (detailed below). Home of the G15 / G18 / §10.3 fixes
- ✅ 3d — Approval rules domain services (DE needs an approved DR; last approved DR can't be deleted)
  and the approval-state writer port (detailed below). Its legacy-column adapter comes with 5d
  (decision 6)
- ✅ 3e — Event cost projection port (detailed below)

### ✅ 3b — DisasterRecord root entity + repository port (light)

**Branch:** `feature/ca-de-disaster-record-entity`

**Intent for `/openspec-propose`:**

```
Create the DisasterRecord aggregate root in
app/domains/disaster-events/domain/DisasterRecord.ts with a private constructor and a static
rehydrate() factory carrying only what the parent-record checks and the early child slices need: id,
tenantId (country_accounts_id) and disasterEventId (nullable). Approval status is NOT a field on
the entity: it is read through the approval-state port (decision 6), so the entity never holds a
second copy of it. Define IDisasterRecordRepository in application/ports/ with a single method,
findById(id, tenantId, tx?), following HE's IHazardousEventRepository: returns the record, and throws
the same NotFoundError whether the id is missing or belongs to another tenant, so callers cannot tell
the two apart. The remaining
disaster_records columns, create()/validation, save, list and delete are added by 4d/4e, not here.
Zero framework dependencies on the entity.
```

**Files touched:**

- `app/domains/disaster-events/domain/DisasterRecord.ts` + `.test.ts` (new)
- `app/domains/disaster-events/application/ports/IDisasterRecordRepository.ts` (new)

**Test tier:** unit (rehydrate keeps the three fields; empty id / tenant rejected).

### ✅ 3c — Parent-record checks (tenant ownership + approval lock)

**Branch:** `feature/ca-de-parent-guard`

**Depends on:** 3b, 0-early item 5 (the parity table).

**From 3b:** both parent-record functions need an optional `tx`, passed on to `findById`, so a child
use case can load the parent inside its own transaction.

**Research (2026-11-30) — where each check belongs.** Today's single check
(`requireDisasterRecordAccess` → `canEditDataCollectionRecord(role, status)`) mixes three different
concerns, and the guidance places them differently:

| Concern                                                                         | Industry guidance                                                                                                                                                                                                                                                         | HE today                                                                                                                                                  | DE/DR decision                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tenant ownership** of the parent record (object-level authorization)          | Scope every lookup by object id **and** tenant, on every request, where the resource is loaded, so no entry point (web, API, CSV, jobs) can skip it; a foreign object should look the same as a missing one (OWASP API1 BOLA guidance as summarised by secondary sources) | Use case loads via `repository.findById(id, tenantId)`; miss → `NotFoundError`                                                                            | Same as HE: in the use case, via `IDisasterRecordRepository.findById` → `NotFoundError` (404)                                                                                                                                                              |
| **Role permission** ("may this caller edit data at all")                        | Identity and role are application/edge concerns, kept out of the domain model                                                                                                                                                                                             | Presentation guard `requireEditDataPermission` (`roleHasPermission(role, "EditData")`)                                                                    | Same as HE: stays at the edge. Web routes keep `authLoaderWithPerm("EditData")`; the API key's tenant check stays in `apiAuth`                                                                                                                             |
| **Approval lock** (waiting-for-validation / validated / published can't change) | A state rule about the entity, not about who is asking: belongs with the domain, answered the same for every caller                                                                                                                                                       | `application/editPolicy.ts` `isStatusAwareEditBlocked(role, status)` mixes role and status; moved to the application layer so CSV import shares it (OD-7) | **Approved 2026-12-01 (HE follows via its 6n):** status-only rule in the domain, reusing 6n's `validation-workflow/domain/EditLock.ts` `isEditLocked(status)` via the legacy-to-`Status` mapping; no role input. Enforced in the use case for every caller |

**Why the split keeps today's behaviour exactly:** every child route already requires `EditData`
before `requireDisasterRecordAccess` runs, and `EditData` is held only by data-collector,
data-validator and admin (`roles.ts`). For those roles `canEditDataCollectionRecord` reduces to
"status not locked"; data-viewer, super_admin and no-role callers never pass the `EditData` gate.
So `EditData && !isEditLocked(status)` equals `EditData && canEditDataCollectionRecord(role, status)`
for every role. The gate must be on both sides: without it, `canEditDataCollectionRecord` alone is
true for super_admin and unknown roles on an unlocked record. The parity test proves it over the full
role × status table.

**Consequence:** the API's status-only lock (decision 8) is no longer a special case. Web and API use
the same domain rule, and the "actor" union from the earlier draft is dropped.

**Intent for `/openspec-propose`:**

```
Add the parent-record checks every DisasterRecord child use case runs before reading or writing.
(1) Reuse HE 6n's status-only rule instead of a second list: isEditLocked(status: Status | null)
in app/domains/validation-workflow/domain/EditLock.ts. Lift legacyApprovalStatusToStatus from
hazardous-events/application/csv/approvalStatusMapping.ts into validation-workflow (it maps legacy
approval strings to Status and is not HE-specific; repoint HE's three importers). DE/DR's lock check
is then isEditLocked(legacyApprovalStatusToStatus(status.toLowerCase())): waiting-for-validation,
validated and published lock; anything else, including unknown values (mapped to null), does not,
which matches roles.ts. No role input: role
permission (EditData) stays at the route edge, as in HE. Child writes and deletes both use this
rule today, so canDeleteDataCollectionRecord is not ported. Unit test: for every role x status in
the 0-early parity table, roleHasPermission(role, "EditData") && loadWritableParentRecord resolves equals
roleHasPermission(role, "EditData") && canEditDataCollectionRecord(role, status).
(2) application/ports/IApprovalStateReader.ts:
getRecordApprovalStatus(recordId, tenantId, tx?) returning the legacy status string (decision 6: legacy
columns, read only; writes come with 3d/4f). (3) application/parentRecordAccess.ts, two functions the
child use cases call, following HE's tenant-scoped-load-in-the-use-case pattern:
loadReadableParentRecord(recordId, tenantId, tx?) and loadWritableParentRecord(recordId, tenantId, tx?).
Missing or other-tenant record -> NotFoundError (today's 404, no tenant leak); locked ->
AuthorizationError (today's 403, same error type HE uses for its status block). Both return the
rehydrated DisasterRecord so the caller can check that a child row belongs to it. No presentation
code in this intent.
```

**Files touched:**

- `app/domains/validation-workflow/` — `legacyApprovalStatusToStatus` lifted from HE (+ test moved);
  HE's `importRowPolicy.ts`, `mapCsvRowToCommand.ts`, `exportRowCells.ts` repointed (decided
  2026-12-02; reuses 6n's `isEditLocked`, no DE-owned lock table)
- `app/domains/disaster-events/application/ports/IApprovalStateReader.ts` (new)
- `app/domains/disaster-events/application/parentRecordAccess.ts` + `.test.ts` (new)

**Test tier:** unit with in-memory port fakes; parity test against `roles.ts` (`canEditDataCollectionRecord`
and `roleHasPermission`).

**Sources:** [Milan Jovanović — Authentication and Authorization in Clean Architecture](https://milanjovanovic.tech/blog/authentication-authorization-clean-architecture);
[CodeOpinion — authorization in the domain vs application layer](https://codeopinion.com/?p=11399);
[Authorization in use cases, not controllers](https://dev.to/gabrielanhaia/authorization-in-use-cases-not-controllers-2gjj);
[Domain permissions — resource-ownership guards and not-found vs forbidden](https://kanaria007.github.io/saas-architecture-review-navigator/en/categories/domain/domain-permissions);
[Vaadin — DDD and hexagonal: security in the application service](https://origin.vaadin.com/learn/tutorials/ddd/ddd_and_hexagonal);
[Milan Jovanović — invariants belong in the domain model](https://www.milanjovanovic.tech/blog/what-invariants-are-and-why-a-domain-model-is-the-best-place-to-enforce-them);
[BOLA — scope every lookup by id and tenant](https://ldamoredev.github.io/cibersecurity-notes/en/cybersecurity/api-security/broken-object-level-authorization.html);
[Invicti — preventing BOLA in REST APIs](https://www.invicti.com/blog/web-security/how-to-prevent-bola-rest-api);
OWASP API1:2023 Broken Object Level Authorization (owasp.org/API-Security/editions/2023/en/0xa1-bola/), read directly and quoted in `ca-de-parent-record-checks` design.md.

### ✅ 3e — Event cost projection port

**Branch:** `feature/ca-de-cost-projection-port`

**Not on the 6b-1 path:** CSV export / lists are reads. Needed by 6a-1, 6a-2, 6b-2, 6d and 4d: the
sector-relation delete has recalculated since `782d6246`.

**Intent for `/openspec-propose`:**

```
Add application/ports/IEventCostProjection.ts with one method,
recalculateForRecord(disasterRecordId, tenantId, tx), which recomputes the linked disaster event's
*_calc cost columns. Argument rule for DE/DR ports: ids, then tenantId, then tx last; tx? for a
read that may run alone, tx when the call must be part of a write. Tx is a type-only import, same
carve-out as ITransactionRunner. The infrastructure adapter (5b-2) wraps the existing
updateTotalsUsingDisasterRecordId in
app/backend.server/models/analytics/disaster-events-cost-calculator.ts unchanged, so the new and
legacy callers compute identical totals during the transition. This re-homes the 2026-08-21
cost-rollup proposal as a port only: the calculator itself is not rewritten, its triggers are not
changed (losses, DR create and delete, damages and disruption deletes still don't recalculate, a
record's unlink or move to another event still leaves the previous event stale: DEF-070..072
preserved), and the Number() line, which adds 0, is left for 9b. Use cases call the port inside
the same transaction as their write.
```

**Files touched:**

- `app/domains/disaster-events/application/ports/IEventCostProjection.ts` (new)

**Test tier:** none beyond `tsc`; the adapter is tested in 5b-2.

### ✅ 3a — DisasterEvent root entity + repository port

**Branch:** `feature/ca-de-disaster-event-entity`

**Depends on:** 1, 0a/0b merged.

**From 3b:** only `create()` follows HE, whose entities have no `rehydrate()`. `rehydrate()` follows 3b:
it checks structure, not business rules, so older stored rows still load.

**Intent for `/openspec-propose`:**

```
Create the DisasterEvent aggregate root in app/domains/disaster-events/domain/DisasterEvent.ts,
following HE's HazardousEvent shape (private constructor, static create() and rehydrate(), zero
framework dependencies). Fields: id, tenantId, hazardousEventId (nullable), legacy parent
disasterEventId (nullable), recordingOrganizationId, HIP hazard/cluster/type ids (legacy columns
kept, decision 3), nationalDisasterId, otherId1-otherId3, nameNational, glide, nameGlobalOrRegional,
the start/end date, date-time and local-date fields, durationDays, official-warning fields, dataSource, the
economic and response/humanitarian amounts, the four *_Override cost columns, apiImportId,
legacyData, created/updated attribution; plus the spatial footprint (divisions + geometries) and
attachments and links (disaster_event_attachment, disaster_event_link) as parts of the root, since
the form always saves them together. NOT on the entity: the four *_Calc cost columns (owned by the
cost projection, 3e) and the approval columns (decision 6: approval-state port). One date rule
(option B, decided 2026-12-22; DEF-086 tracks unifying the format with HE's): the format is DE's
current one (YYYY, YYYY-MM or YYYY-MM-DD, years 0000-9999, real calendar days only), the order is
HE's (the start's first day must not be after the end's last day; equal dates pass), and an empty
date is allowed. create() applies it, rehydrate() never does, and an update applies it only to the
dates it sets. No other field rule moves into the entity: the rest is per-path parsing, kept by 7a,
7d and 7e. Define IDisasterEventRepository in application/ports/ with five methods:
findById(id, tenantId, tx?) throwing NotFoundError for missing or other-tenant ids,
existsInTenant(id, tenantId, tx?), insert(entity, tx) (also writes the empty `event` supertype row,
as today), update(entity, parts, tx) and delete(id, tenantId, tx) (keeps the `event` row, DEF-075).
Moved to the intent that first calls them: findAll/countAll to 4b, findIdByApiImportId to 7d,
findExportRows and DisasterEventExportRow to 7e, DisasterEventDto to 4a-1, and findByIdForUpdate to
4a-1 if it locks the row.
Same-tenant rules for hazardousEventId and the legacy parent are checked by the use cases (4a-1)
through this port, not by the entity.
```

**Files touched:**

- `app/domains/disaster-events/domain/DisasterEvent.ts` + `.test.ts` (new)
- `app/domains/disaster-events/domain/DisasterEventDates.ts` + `.test.ts` (new)
- `app/domains/disaster-events/application/ports/IDisasterEventRepository.ts` (new)

**Test tier:** unit (both factories, structure checks, the date rule). The port is type-only; its
scenarios are tested in 5a.

### ✅ 3d — Approval rules + approval-state writer port

**Branch:** `feature/ca-de-approval-rules`

**Depends on:** 3a, 3b, 3c.

**Intent for `/openspec-propose`:**

```
Bring the cross-aggregate approval rules into one place each. Today each rule exists in two or
three copies (0c). (1) domain/EventApprovalRule.ts: a disaster event may move to validated or
published only if at least one same-tenant linked disaster record is validated or published
(today: ensureDisasterEventHasApprovedDisasterRecords in approvalWorkflowService.ts and
updateDisasterEventStatusService in disasterEventService.ts). (2) domain/LastApprovedRecordRule.ts:
when a record is validated/published, linked to a validated/published event, and is that event's
only such record, it may not be deleted or moved back to a non-approved status (today:
deleteAllDataByDisasterRecordId at disaster_record.ts:970-1018; its copy disasterRecordsDeleteById
at :847-895, which has no production caller and which 9b removes; and
updateDisasterRecordStatusService L91-116). Unlinking such a record is NOT guarded today (DEF-079,
preserved: the rule is not applied on unlink). Both rules are pure functions over plain inputs;
use cases load the inputs. (3) Extend the approval-state port (decision 6) with
application/ports/IApprovalStateWriter.ts: setStatus(entityId, entityType, tenantId, transition,
actingUserId, tx) with today's column effects per transition, each also setting updated_at
(submit-for-validation sets waiting-for-validation + submitted by/at; reset-to-draft sets draft
and clears all attribution; validate, from the detail page, sets validated by/at and clears
published by/at; validate-from-form, from the edit form, sets validated by/at and keeps published
by/at; publish sets published by/at AND overwrites validated by/at with the publisher, preserved;
return sets needs-revision and clears validated and published by/at), plus validation-assignment
create/delete and rejection insert, all on the caller's transaction and tenant-scoped (today:
id-only; the edit form's status write already runs on its tx, but its assignment writes and all
the detail page's writes use the global connection, §10.5).
```

**From 3c:** `statusToLegacyApprovalStatus("REJECTED")` returns `""`, which is right for a CSV cell but
must never be written to the status column: the writer has no REJECTED transition.

**Files touched:**

- `app/domains/disaster-events/domain/{EventApprovalRule,LastApprovedRecordRule}.ts` + tests (new)
- `app/domains/disaster-events/application/ports/IApprovalStateWriter.ts` (new)

**Test tier:** unit (each rule's truth table; the unguarded unlink is pinned at type level, not as a
truth-table case).

### ✅ Shared guards (2026-12-28)

The copied `assertNonEmptyString`, `isInvalidDate`, `cloneDate` and `cloneRequiredDate` helpers now live
once in `app/domains/shared/domain/{assertNonEmptyString,dateGuards}.ts`, used by DE/DR, HE and
`validation-workflow`. Phase 4 use cases import them from there.

🏁 **Phase 3 gate:** before the phase PR to `dev`, on the phase branch rebased on the latest `dev`:

- `yarn tsc` passes, and no Phase 3 file imports the database, Drizzle, NestJS or React Router at
  runtime (`import type { Tx }` is allowed). Its tests are unit tests with no PGlite.
- `yarn test:run2` (it includes the DOM project) and `yarn test:run3` pass.
- `yarn test:e2e` fails nothing beyond the 16 specs that already fail on `dev` (DEF-083, DEF-084).

**Gate passed (2026-12-28)** and merged to `dev`: `yarn tsc` clean, `yarn test:run2` 333 files / 6461 tests
(+1 todo), `yarn test:run3` 74 files / 645 tests, all green. `yarn test:e2e`: 73 passed, 18 failed: the
16 known specs plus two timing-dependent tests that Phase 3 did not cause. One failed 10/10 on `dev`
too; the other passed 10/10 when repeated. Both were fixed the same day (see the HE 6n prerequisite notes).

## Phase 4 — Root use cases

4a is split three ways (HE lesson: keep intents small). The full DE compose (one form submission
saving the root, sub-entities, causality and DR links in one transaction) is orchestrated by 7a.

- 🔷 4a-1 — Create / Update DisasterEvent root
- 🔷 4a-2 — Sync DE causal links (HE and DE) through `event-causality`
- 🔷 4a-3 — Link / unlink DisasterRecords from the event side
- 🔷 4b — Get / List DisasterEvent
- 🔷 4c — Delete DisasterEvent
- 🔷 4d — Create / Update / Link DisasterRecord
- 🔷 4e — Get / List / Delete DisasterRecord
- 🔷 4f — Approval actions for DE and DR

All detailed below. Every use case follows HE's shape: a class with constructor injection, a
Command input with `tenantId` and `actingUserId`, `findById(id, tenantId)` → `NotFoundError`,
`ITransactionRunner` for multi-write work (with `outerTx` so 7a can compose), `IAuditLogPort` for
audit rows, `IAttachmentStoragePort` for files.

### 🔷 4a-1 — Create / Update DisasterEvent root

**Branch:** `feature/ca-de-create-update-event` · **Depends on:** 3a (repository via fakes; 5a implements it)

```
Add CreateDisasterEventUseCase and UpdateDisasterEventUseCase. Current behaviour (0a): validate,
check that hazardousEventId (if set) is a same-tenant HE, write the event (+ empty `event` row on
create), rewrite the spatial footprint, write the audit row. Changes, all security or atomicity
only: (1) one helper replaces the four duplicated HE-tenant checks (DEF-048); (2) the legacy parent
disasterEventId must be a same-tenant DE (G7, if 0g confirms it); (3) the tenant always comes from
the command, never from the payload (closes the CSV/API path where fieldsDefApi passes
countryAccountsId through, G21); (4) audit rows are awaited inside the transaction and carry
real oldValues, and the API update path writes one too (today it writes none) — visible change,
approved 2026-12-01; (5) approvalStatus is not accepted as a field (G23): status changes only
through 4f. Attachments and links are written as
parts of the root; files are saved through IAttachmentStoragePort after commit, like HE
(DEF-074 fixed for the root's own attachments).
```

**Files:** `application/use-cases/{CreateDisasterEvent,UpdateDisasterEvent}.ts` + tests ·
**Tier:** unit + PGlite integration · **Closes:** DEF-048 dedupe, G7, G21 (DE), G23 (DE), DEF-074
(root) · **Preserved:** `event` row on create, validation, HIP columns.

**From 3a (2026-12-22):**

- The `validate` in "Current behaviour" is HE's (`event.ts:528`, only caller `:606`). DE's other
  field rules are per-path parsing, kept by 7a, 7d and 7e.
- The hazardous-event tenant check needs a lookup of HE data, not `IDisasterEventRepository`. Only
  the legacy-parent check (G7) uses `existsInTenant`.
- Build the updated event with `rehydrate()`, never `create()`. Call `assertDisasterEventDateFormat`
  on each date the command sets and `assertDisasterEventDateOrder` on the resulting pair, and
  neither when no date is set.
- Add `findByIdForUpdate` if the update writes merged values, because an API or CSV update is
  partial today.
- Add `DisasterEventDto` if the use cases return event data. Pass `update`'s part flags from the
  command: `true` only when the request carries the attachments or links field.

### 🔷 4a-2 — Sync DE causal links

**Branch:** `feature/ca-de-causal-links` · **Depends on:** 4a-1, 5c

```
Add SyncDisasterEventCausalLinksUseCase: given the selected triggering/triggered HE ids and
triggering/triggered DE ids, diff against the current event_causality rows and apply the changes
through the event-causality port (5c). Every selected HE and DE must be in the command's tenant
(G6 / DEF-046 for DE; HE already checked today). Keep today's cycle rules exactly: a DE cannot
trigger itself, a descendant cannot be selected as triggering, an ancestor cannot be selected as
triggered (tenant-scoped recursive queries). A violation throws ValidationError, which rolls back
the whole compose transaction (DEF-047 fixed for DE: today the earlier writes commit).
```

**Files:** `application/use-cases/SyncDisasterEventCausalLinks.ts` + tests · **Tier:** unit +
PGlite integration · **Closes:** G6 / DEF-046, DEF-047 (DE).

### 🔷 4a-3 — Link / unlink DisasterRecords from the event

**Branch:** `feature/ca-de-event-record-links` · **Depends on:** 4d

```
Add SyncEventRecordLinksUseCase: for each selected record call LinkDisasterRecordUseCase (4d) with
this event, and unlink records no longer selected, as today's syncLinkedDisasterRecords does. Each
link recalculates the new event's costs through 4d (unchanged); the previous event's totals are
not recalculated (DEF-072, preserved); unlinking an approved record is not guarded (DEF-079,
preserved).
```

**Files:** `application/use-cases/SyncEventRecordLinks.ts` + tests · **Tier:** unit + PGlite.

### 🔷 4b — Get / List DisasterEvent

**Branch:** `feature/ca-de-get-list-event` · **Depends on:** 3a

```
Add GetDisasterEventByIdUseCase (tenant-scoped; today's disasterEventById has no tenant filter,
§10.5) returning the root plus its declarations, responses, assessments (+ sectors), attachments,
links and linked HE/DE/DR summaries as DTOs, and ListDisasterEventsUseCase with today's filters
(name, organization, status, HIP type/cluster/hazard, my records, pending my action) and the rule
that users without EditDisasterEvent see only validated/published. Public detail access is kept
as today (published only, and still 401 without a session tenant). Linked-event summaries read
event_causality through the event-causality port with the tenant applied (today four selects
without tenant, then tenant-scoped reads).
```

**Files:** `application/use-cases/{GetDisasterEventById,ListDisasterEvents}.ts` + tests ·
**Tier:** unit + PGlite · **Closes:** §10.5 (read).

**From 3a (2026-12-22):** adds `findAll` and `countAll` to `IDisasterEventRepository` with today's
filters, as a list projection that includes the approval status (not on the entity), and extends
`DisasterEventDto` (4a-1) for detail and list.

### 🔷 4c — Delete DisasterEvent

**Branch:** `feature/ca-de-delete-event` · **Depends on:** 3a, 4e

```
Add DeleteDisasterEventUseCase with today's behaviour (0a): in one transaction delete validation
assignment and rejection rows, unlink this tenant's records, delete the event (child tables
cascade); remove the upload folder through IAttachmentStoragePort after commit. Preserved: the
`event` row is left behind (DEF-075), no approval guard (DEF-077), the legacy-parent FK failure
(DEF-076) — mapped to ConflictError instead of a raw 500 only if 0g shows the generic error is the
current visible behaviour worth keeping; otherwise preserved as is. Permission stays
DeleteDisasterEvent at the edge.
```

**Files:** `application/use-cases/DeleteDisasterEvent.ts` + tests · **Tier:** unit + PGlite.

**From 3d (2026-12-23):** delete the event's assignment rows through
`IApprovalStateWriter.deleteValidationAssignments`, and its rejection rows through
`deleteRejections`, which 4e adds to the port.

### 🔷 4d — Create / Update / Link DisasterRecord

> **Phase 0 decision (2026-12-18):** 4d also fixes **G25**: the DR save must accept only the session tenant's division ids (today it checks only that they exist). Closes at 7c, 7d and 7e.

**Branch:** `feature/ca-de-create-update-record` · **Depends on:** 3b, 5b, 5b-2

```
Extend DisasterRecord (3b) with the remaining disaster_records fields (location, dates, warning,
data sources, assessment fields, attribution, legacyData, JSONB attachments, HIP triplet,
apiImportId) and today's validation (start/end pair and order, HIP triplet complete). Add
CreateDisasterRecordUseCase, UpdateDisasterRecordUseCase and LinkDisasterRecordUseCase: HIP ids
looked up as today, the linked event must be in the tenant, footprint rewritten, attachments JSONB
written inside the transaction with the tenant applied (today after commit, by id only), new
event's costs recalculated via IEventCostProjection on update and link; create does not
recalculate, as today (decided 2026-12-22); previous event not recalculated (DEF-072, preserved);
unlink not guarded (DEF-079, preserved). Tenant only from the command (G21);
approvalStatus not accepted as a field (G23).
```

**Files:** `domain/DisasterRecord.ts` (extended), `application/use-cases/{CreateDisasterRecord,
UpdateDisasterRecord,LinkDisasterRecord}.ts` + tests · **Tier:** unit + PGlite.

### 🔷 4e — Get / List / Delete DisasterRecord

**Branch:** `feature/ca-de-get-list-delete-record` · **Depends on:** 3d, 4d, 5b (child rows are
removed through one record-scoped `IRecordChildrenDeletionPort`, not through the Phase 6 slices)

```
Add GetDisasterRecordByIdUseCase (child reads scoped through the parent, today id-only),
ListDisasterRecordsUseCase (today's filters; public visitors see published records of all tenants,
intended per §10.7; data-viewer sees validated/published only) and DeleteDisasterRecordUseCase:
LastApprovedRecordRule (3d) checked inside the transaction (today before it, on a separate
connection), then non-economic losses, damages, losses, disruption, sector relations, human
effects, validation rows and the record, all in ONE transaction (DEF-069 fixed: human effects are
outside it today). Event costs are not recalculated (DEF-070, preserved). The delete rule
canDeleteDataCollectionRecord is enforced server-side for web and API (G24): admin and
data-validator in any status; data-collector only when not waiting-for-validation, validated or
published. API keys have no role: API delete uses the status-only form of that rule (refused for
waiting-for-validation, validated, published), consistent with decision 8 (decision 11).
```

**Files:** `application/use-cases/{GetDisasterRecordById,ListDisasterRecords,DeleteDisasterRecord}.ts`
and tests · **Tier:** unit + PGlite · **Closes:** DEF-069, G24.

**From 3d (2026-12-23):**

- Call `assertNotLastApprovedRecord(input, { kind: "delete" })` inside the transaction.
- If 4e comes before 4f, add the two reads the rules need to `IApprovalStateReader`: the statuses
  of the tenant's records linked to an event, as `{ id, status }`, and the status of a record's
  linked event within the tenant, or `null` for none, a missing one or another tenant's.
- Delete the validation rows through `IApprovalStateWriter.deleteValidationAssignments`, and add
  `deleteRejections` to that port for the rejection rows, which 3d's writer does not cover.

### 🔷 4f — Approval actions for DE and DR

**Branch:** `feature/ca-de-approval-actions` · **Depends on:** 3d (tested against fakes; 5d implements
the adapters after it)

```
Add ProcessDisasterApprovalActionUseCase covering both entry points today: the form's workflow
actions (submit-validation with validator ids, submit-draft, submit-validate, submit-publish,
submit-return — handleApprovalWorkflowService) and the detail page's actions (validate, publish,
return with comment — processApprovalStatusActionService). Same transitions and column effects as
today via IApprovalStateWriter (3d), the EventApprovalRule and LastApprovedRecordRule applied
inside the transaction, assignment / rejection rows on the same transaction and tenant-scoped
(§10.5), e-mails sent after commit through a notification port (today before commit, errors
swallowed — keep swallowing, only move the timing). Return with an empty comment is refused
before the status changes (today it changes the status, then fails) — visible change, approved
2026-12-01. Validate / publish / return from the detail page require a data-validator or admin
role (holders of ValidateData), checked in the use case (G22, approved 2026-12-01).
```

**Files:** `application/use-cases/ProcessDisasterApprovalAction.ts`,
`application/ports/IApprovalNotificationPort.ts` + tests · **Tier:** unit + PGlite ·
**Closes:** §10.5 (write), G22.

**From 3d (2026-12-23):**

- Derive each rule's target status from the `ApprovalTransition` with an exhaustive map, never an
  `as` cast: `statusToLegacyApprovalStatus` returns a plain `string`.
- Writes per action, in one transaction:

  | Action                    | `setStatus` transition  | Row writes                                            |
  | ------------------------- | ----------------------- | ----------------------------------------------------- |
  | Form `submit-validation`  | `submit-for-validation` | `createValidationAssignments`, one per validator      |
  | Form `submit-draft`       | `reset-to-draft`        | `deleteValidationAssignments`                         |
  | Form `submit-validate`    | `validate-from-form`    | `deleteValidationAssignments`                         |
  | Form `submit-publish`     | `publish`               | `deleteValidationAssignments`                         |
  | Detail validate / publish | `validate` / `publish`  | `deleteValidationAssignments`                         |
  | Detail return             | `return`                | `insertRejection`, then `deleteValidationAssignments` |

- The form's `submit-return` is not modelled (decided 2026-12-23). Once 7a and 7c check the lock in
  the action (G15), it is unreachable; the 0c pin `approval-workflow.test.ts:212-230` flips then.
- Apply `assertNotLastApprovedRecord` with a status change either on the detail page's return only,
  as today, or before every DR transition away from approval. Both give the same result on every
  path that is reachable once the action checks the lock.
- Check before calling the writer, which checks none of these: `assertEventMayBeApproved` before an
  event's `validate`, `validate-from-form` and `publish`; the role (G22: validator or admin on the
  detail page, admin for the form's publish); that the user belongs to the tenant; the form path's
  from-status preconditions (`shouldProcess`); a non-empty comment before `return`; at least one
  validator for `submit-for-validation`.
- Security fix: check that every validator belongs to the tenant. Today a crafted POST can assign
  another tenant's user, who then gets the e-mail.
- Decide what an unknown validator id does. The port rejects it, which rolls back the transaction;
  today's code skips the rows, still changes the status and still sends the e-mail.
- DEF-085's trigger fires here. It now also covers the rules' check-then-write race: two
  transactions can each return one of an event's two approved records, or validate an event while
  its only approved record is returned.
- If 4f comes before 4e, add the two reads the rules need to `IApprovalStateReader` (see 4e).

## Phase 5 — Root repositories + module wiring

- 🔷 5a — `DrizzleDisasterEventRepository` (+ move `countReferencingDisasterEvents` here from HE, DEF-032)
- 🔷 5b — `DrizzleDisasterRecordRepository` + approval-state reader + minimal `DisasterEventsModule`
  (detailed below)
- 🔷 5b-2 — `LegacyEventCostProjectionAdapter` (detailed below; needed by 6a-1 / 6a-2 / 6b-2 / 6d / 4d)
- 🔷 5c — `event-causality` port extension for DE link listing / sync (CTEs already tenant-scoped;
  `listCurrentDisasterEventLinks` / `createMany` / `deleteById` are not)
- 🔷 5d — `DisasterEventsModule` wiring completed (unit-of-work, approval-state writes, attachments,
  audit log)

### 🔷 5b — DisasterRecord repository, approval-state reader, minimal module

**Branch:** `feature/ca-de-disaster-record-repository`

**Depends on:** 1, 3b, 3c.

**From 3b:** a malformed id gives `NotFoundError` before any query, as HE's port does. This intent's
proposal specifies the check. The adapter takes the entity's `tenantId` from the stored row, not from
the `findById` argument, so a missing tenant filter shows up in tests.

**From 3c:** the approval-state reader rejects with the same `NotFoundError` as `findById` when no row
matches (never `null` or a default status), takes the optional `tx` and reads through it, and reads the
column `"approvalStatus"` (camel case, quoted).

**Intent for `/openspec-propose`:**

```
Implement the early-track infrastructure for app/domains/disaster-events/.
(1) infrastructure/DrizzleDisasterRecordRepository.server.ts implementing IDisasterRecordRepository
.findById with one query on disaster_records filtered by id AND country_accounts_id, throwing
NotFoundError when no row matches.
(2) infrastructure/LegacyApprovalStateReader.server.ts implementing IApprovalStateReader from
disaster_records."approvalStatus", filtered by tenant (decision 6). (3) Injection tokens next to each
adapter, following HE's *RepositoryToken.ts pattern. (4) infrastructure/DisasterEventsModule.server.ts
providing the two adapters and ITransactionRunner to the child use cases, registered in
app/infrastructure/CoreModule.server.ts beside HazardousEventsModule. Existing tables only, no schema
change; Drizzle table imports stay in app/drizzle/schema/ (no table relocation in this refactor).
5d later completes the module; 4d/4e extend the repository.
```

**Files touched:**

- `app/domains/disaster-events/infrastructure/DrizzleDisasterRecordRepository.server.ts` (new)
- `app/domains/disaster-events/infrastructure/LegacyApprovalStateReader.server.ts` (new)
- `app/domains/disaster-events/infrastructure/{DisasterRecordRepositoryToken,ApprovalStateReaderToken}.ts` (new)
- `app/domains/disaster-events/infrastructure/DisasterEventsModule.server.ts` (new)
- `app/infrastructure/CoreModule.server.ts` (register the module)

**Test tier:** PGlite integration under `tests/integration/domains/disaster-events/`: same-tenant hit,
other-tenant and missing id (same `NotFoundError`), a stored record with no tenant (`NotFoundError`),
a read through `tx` that sees the transaction's uncommitted change, approval status read per tenant and
returned unchanged, letter case included; a
compile-time check that `findById` cannot be called without `tenantId`.

### 🔷 5b-2 — Legacy event cost projection adapter

**Branch:** `feature/ca-de-cost-projection-adapter`

**Depends on:** 3e, 5b. 6a-1 also needs this: its delete already recalculates today.

**Intent for `/openspec-propose`:**

```
Add infrastructure/LegacyEventCostProjectionAdapter.server.ts implementing IEventCostProjection.
Before calling the calculator, read the record by id and tenant through tx with 5b's findById; no
row -> throw its NotFoundError and write nothing. Otherwise call
updateTotalsUsingDisasterRecordId(tx, disasterRecordId) from disaster-events-cost-calculator.ts
with the caller's transaction. The sums stay unfiltered by tenant, and the event's tenant is not
checked, so totals equal today's. Register it with a token in DisasterEventsModule. No change to
the calculator.
```

**Files touched:**

- `app/domains/disaster-events/infrastructure/LegacyEventCostProjectionAdapter.server.ts` + token (new)
- `app/domains/disaster-events/infrastructure/DisasterEventsModule.server.ts`

**Test tier:** PGlite integration: totals after the adapter call equal totals after a direct legacy
call on the same data; a rollback of the caller's transaction also rolls back the recalculation;
missing, other-tenant and no-tenant records reject with `NotFoundError` and write nothing; an
unlinked record writes nothing; the totals include a change the caller's `tx` has made but not
committed; a failed recalculation rejects and rolls back the caller's write; with a record of another
tenant linked to the event (inserted directly), the sums still include it; a compile-time check that
`recalculateForRecord` cannot be called without `tenantId` or `tx`.

**Open for this intent's design (from 3e):** (1) A stray `dr` passed as `tx` hangs a PGlite test and in
production runs outside the save: should the adapter refuse a `tx` that is not a transaction? (2)
Call `updateTotals(tx, record.disasterEventId)` with the record already read, so a record deleted
between the two reads cannot produce the calculator's plain `Error`? (3) Inject
`IDisasterRecordRepository` through its token, not the concrete 5b adapter.

### 🔷 5a — DisasterEvent repository (+ DEF-032)

**Branch:** `feature/ca-de-disaster-event-repository` · **Depends on:** 3a, 5b

```
Implement DrizzleDisasterEventRepository.server.ts for IDisasterEventRepository (3a) on the
existing tables, every query tenant-scoped (today several DE reads and child repositories are keyed
by id only, 0a). insert writes the empty `event` row then disaster_event, as today. The footprint
reuses today's geometry handling (ST_MakeValid(ST_GeomFromGeoJSON)); division ids are checked
against the tenant (the model checks the id only; the form route already filters by tenant,
edit.$id.tsx:297-301). DEF-032: expose countByHazardousEventId(heId) through a small
DE-owned port, IDisasterEventReferenceQuery, and repoint HE's DeleteHazardousEventUseCase to it;
remove countReferencingDisasterEvents from IHazardousEventRepository and its Drizzle class. Same
query as today (count of disaster_event rows with that hazardous_event_id, tenant deliberately not
applied so HE delete still sees every reference). Register in DisasterEventsModule; HE's module
imports the DE port token.
```

**Files:** `infrastructure/DrizzleDisasterEventRepository.server.ts`, `DisasterEventRepositoryToken.ts`,
`application/ports/IDisasterEventReferenceQuery.ts` + adapter (new); HE:
`IHazardousEventRepository.ts`, `DrizzleHazardousEventRepository.server.ts`, `DeleteHazardousEvent.ts`,
`HazardousEventsModule.server.ts` (DEF-032 move) · **Tier:** PGlite integration (tenant scoping,
the DEF-032 count incl. cross-tenant, existing HE delete tests unchanged) · **Closes:** DEF-032.

**From 3a (2026-12-22):** add the port spec's scenarios to the test list:

- the not-found cases, including a malformed id before any query and a row with no tenant;
- `existsInTenant`;
- the `event` row written on insert and kept on delete;
- the stored event returned by `insert` and `update`;
- the tenant division filter;
- `update` leaving the creation, approval and `*_calc` columns;
- the part flags;
- the four concurrency scenarios;
- the duplicate import id;
- a blocked delete.

Unlike HE's adapter (`DrizzleHazardousEventRepository.server.ts:962`), 5a's delete keeps the
`event` row. The entity's duplicate-division check is case-sensitive while `uuid` is not, so the
adapter lowercases division ids before writing them.

### 🔷 5c — `event-causality` port extension for DE links

**Branch:** `feature/ca-event-causality-de-links` · **Depends on:** 5a

```
Extend IEventCausalityRepository (today only countReferences) with what 4a-2 and 4b need:
listDisasterEventLinks(deId, tenantId) (today listCurrentDisasterEventLinks, no tenant),
replaceDisasterEventLinks(deId, tenantId, triggering/triggered HE and DE ids, tx) (today createMany
/ deleteById, no tenant), getDescendantDisasterEventIds / getAncestorDisasterEventIds (today
tenant-scoped recursive CTEs, moved as is) and getLinkedIds for the detail view with the tenant
applied. The legacy functions in app/db/queries/eventCausalityRepository.ts stay until 9b for
remaining legacy callers.
```

**Files:** `domains/event-causality/application/ports/IEventCausalityRepository.ts`,
`infrastructure/DrizzleEventCausalityRepository.server.ts` + tests · **Tier:** PGlite integration
(tenant filters, CTE parity with the legacy functions on the same data).

### 🔷 5d — `DisasterEventsModule` completed

**Branch:** `feature/ca-de-module-wiring` · **Depends on:** 3d, 4a-1..4f, 5a, 5c

```
Complete DisasterEventsModule: register every Phase 4 use case with useFactory wiring in
constructor order (HE pattern), the legacy approval-state writer adapter (decision 6:
disaster_event / disaster_records approval columns + entity_validation_assignment /
_rejection, all tenant-scoped and on the caller's transaction), the notification adapter wrapping
today's e-mail services, IAttachmentStoragePort and IAuditLogPort from domains/shared, and the
record-children deletion adapter used by 4e. Import EventCausalityModule.
```

**Files:** `infrastructure/DisasterEventsModule.server.ts`, `LegacyApprovalStateWriter.server.ts`,
`ApprovalNotificationAdapter.server.ts`, `DrizzleRecordChildrenDeletionAdapter.server.ts` + tokens ·
**Tier:** PGlite integration (each adapter), a NestJS context test that every use case resolves.

**From 3d (2026-12-23):** the approval-state writer adapter writes the stored entity types
(`disaster_event`, `disaster_records`), and `deleteValidationAssignments` also deletes a record's
rows stored as `disaster_record`. Every method first checks that the owning entity is in the
tenant, with the same `NotFoundError` for a missing entity and another tenant's, and writes
nothing otherwise. `setStatus` takes "now" from the database clock, one value per call. The adapter
also implements the rule-input reads and `deleteRejections` once 4e or 4f adds them.
`createValidationAssignments` returns without writing for an empty validator list (the Drizzle insert
throws on `values([])`), and `deleteValidationAssignments` resolves when there are no rows. The
concurrency outcomes assume PostgreSQL's default READ COMMITTED isolation.

---

## Phase 6 — Child-aggregate slices (server side, legacy UI kept)

One vertical slice per child aggregate: entity + port → use cases → Drizzle repository → repoint the
existing route `loader`/`action`, JSON API (incl. the child readers `api+/damage+/list.ts`,
`losses+/list.ts`, `disruption+/list.ts`, `nonecolosses+/list.ts`, `human-effects+/*`) and CSV to the
use cases (decision 4). Every slice uses the parent-record checks (3c) and keeps the legacy side effects (cost
recalculation via 3e where it runs today). Ordered by live security risk as of 2026-11-30; the
2026-12-17 audit found G13, G14 (sector delete), G18–G20, §10.2 and §10.3 already fixed on `dev`, so
the order can change when Phase 6 is detailed. A fixed item listed here means "keep the fix".

| Order      | Slice                                                                         | Security fixed                             | Notes                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 6a-1       | SectorRelation delete                                                         | **G13**, G14 (sector delete), G15 (delete) | Smallest possible first fix; supersedes the parked `fix/dr-sector-relation-delete-scope` branch                            |
| 6b-1       | Breakdown read side (damages, losses, disruption): list, CSV export, API list | **§10.2**, §10.3                           | Read models only, no entities; all three tables at once because the routes are near-identical and the leak is in all three |
| 6a-2       | SectorRelation create / update / upsert (web + API)                           | G15, G19, G20                              | Needs 3e + 5b-2 (writes recalculate costs)                                                                                 |
| 6b-2       | Damages write side + view + CSV import + API writes                           | G18, G15                                   | Largest breakdown model (852 lines); assets                                                                                |
| 6c         | Losses write side + view + CSV import + API writes                            | G18 (if verified), G15                     | Never recalculates costs today — preserve                                                                                  |
| 6d         | Disruption write side + view + CSV import + API writes                        | G18 (if verified), G15                     |                                                                                                                            |
| 6e         | NonEconomicLoss                                                               | G14 (noneco delete), G15                   |                                                                                                                            |
| 6f-1, 6f-2 | HumanEffects + HumanEffectsConfig                                             | G15                                        | Fixes the model→handler inverted import; DEF-078 fixed (one transaction)                                                   |
| 6g         | DisasterEventAssessment (+ sectors, attachments)                              | G15                                        | Replaces the near-copy `assessment_api.server.ts` + `attachments_api.server.ts`                                            |
| 6h         | DisasterEventDeclaration (+ attachments)                                      | G15                                        | Same                                                                                                                       |
| 6i         | DisasterEventResponse (+ attachments)                                         | G15                                        | Same                                                                                                                       |

### Early security track (decision 7): dropped 2026-12-17

See decision 7. The slices follow the normal phase order.

### 🔷 6a-1 — SectorRelation delete (G13, G14)

> **2026-12-17:** the security fix this intent was written for is already on `dev` (`782d6246`; see the
> status column in the bounded-context doc). Revise the intent text at propose time: the slice keeps
> today's fixed behaviour rather than introducing it.

**Branch:** `feature/ca-de-sector-relation-delete`

**Depends on:** 0-early, 1b, 3c, 3e, 5b, 5b-2.

**Intent for `/openspec-propose`:**

```
Replace the server side of app/routes/$lang+/disaster-record+/edit-sec.$disRecId+/delete.ts with a
DeleteSectorRelation use case in app/domains/disaster-events/. Since 782d6246 the route already
deletes in a POST action (GET returns 405), scopes the damages, losses and disruption deletes to the
record and tenant (G13 fixed) and runs them in one transaction; keep all of that. (1) POST action
only; GET returns 405. (2) The route keeps authLoaderWithPerm("EditData") and takes the tenant from the
session; the use case calls loadWritableParentRecord(recordId, tenantId) -> 404 / 403 as today. (3) Load the relation by id AND
disaster_record_id = recordId; not found -> 404 (today's 401 for a relation of another record
becomes 404, so no cross-record existence leak). (4) In one ITransactionRunner transaction: delete
damages, losses and disruption rows WHERE record_id = recordId AND sector_id = relation.sectorId,
then the relation row. Division and geometry rows go by the existing FK cascades; attachment files
are not removed (unchanged). (5) Any error rolls the whole delete back and surfaces; nothing is
swallowed. (6) After the deletes, recalculate the event's costs through
IEventCostProjection.recalculateForRecord in the same transaction, as today (since 782d6246),
passing the record id, the session tenant and the transaction. (7) On success redirect to
/disaster-record/edit/:disRecId as today. Ports: ISectorRelationRepository (findInRecord, delete)
and IBreakdownDeletionPort (deleteByRecordAndSector for the three tables), Drizzle adapters
registered in DisasterEventsModule. Legacy UI: the delete link at
disaster-record+/edit.$id.tsx:678 becomes a small POST form with the same label and styling; no
other UI change. damagesDeleteBySectorId, lossesDeleteBySectorId and disruptionDeleteBySectorId have
no other callers and are the G13 hazard itself, so delete them in this change; deleteRecordsDeleteById
also loses its only caller and is deleted.
```

**Files touched:**

- `app/routes/$lang+/disaster-record+/edit-sec.$disRecId+/delete.ts` (loader → action)
- `app/routes/$lang+/disaster-record+/edit.$id.tsx` (link → POST form, line 678)
- `app/domains/disaster-events/application/use-cases/DeleteSectorRelation.ts` + test (new)
- `app/domains/disaster-events/application/ports/{ISectorRelationRepository,IBreakdownDeletionPort}.ts` (new)
- `app/domains/disaster-events/infrastructure/{DrizzleSectorRelationRepository,DrizzleBreakdownDeletionAdapter}.server.ts` + tokens (new)
- `app/domains/disaster-events/infrastructure/DisasterEventsModule.server.ts`
- `app/backend.server/models/{damages,losses,disruption,disaster_record__sectors}.ts` (remove the four functions above)

**Test tier:** unit (use case with fakes); PGlite integration (adapters, rollback on failure);
real-DB: flip 0-early item 1 — other records' and other tenants' rows survive, GET no longer deletes.

**Security closed:** G13, G14 (sector-relation delete), G15 (delete path). **Preserved:** the
event-cost recalculation after the delete, no file cleanup.

### 🔷 6b-1 — Breakdown read side: list, CSV export, API list (§10.2, §10.3)

> **2026-12-17:** the security fix this intent was written for is already on `dev` (`bfd39fad`; see the
> status column in the bounded-context doc). Revise the intent text at propose time: the slice keeps
> today's fixed behaviour rather than introducing it.

**Branch:** `feature/ca-de-breakdown-read-side`

**Depends on:** 0-early, 1b, 3c, 5b.

**Intent for `/openspec-propose`:**

```
Replace the read side of the three per-sector breakdown tables (damages, losses, disruption) with
read-model queries in app/domains/disaster-events/, no entities. Routes: disaster-record+/edit-sub.
$disRecId+/{damages,losses,disruptions}+/_index.tsx loaders, the three csv-export.ts loaders, and
api+/{damage,losses,disruption}+/list.ts. Today csv-export.ts calls findMany with no filter, so it
exports every tenant's rows (§10.2), and _index filters only recordId + sectorId (§10.3). New
behaviour: every web read goes through loadReadableParentRecord(recordId, tenantId) inside the
use case (404 for another tenant's record), and CSV export returns only the rows of that record in
the session tenant: the route lives under one record's path, and the export button is hidden today
(csvExportLinks: false), so only direct-URL users see the change. Column set, order and CSV format
stay exactly as csvExportLoader produces them today (same header logic, spatialFootprint and
attachments skipped). API list keeps its current tenant scoping and pagination, now via the use
case. Query port IBreakdownReadModel (listForRecordAndSector, exportForRecord, listForTenant) with
one Drizzle adapter per table; DTOs out, no Drizzle rows.
```

**Files touched:**

- `app/routes/$lang+/disaster-record+/edit-sub.$disRecId+/{damages,losses,disruptions}+/{_index.tsx,csv-export.ts}`
- `app/routes/$lang+/api+/{damage,losses,disruption}+/list.ts`
- `app/domains/disaster-events/application/use-cases/{ListBreakdownEntries,ExportBreakdownCsv,ListBreakdownEntriesForApi}.ts` + tests (new)
- `app/domains/disaster-events/application/ports/IBreakdownReadModel.ts`, `application/dto/BreakdownRowDto.ts` (new)
- `app/domains/disaster-events/infrastructure/Drizzle{Damages,Losses,Disruption}ReadModel.server.ts` + tokens (new)
- `app/domains/disaster-events/infrastructure/DisasterEventsModule.server.ts`

**Test tier:** unit; PGlite integration (tenant filters); real-DB: flip 0-early item 3 — second-tenant
rows absent from export and list; CSV header and row format byte-identical for same-tenant data.

**Security closed:** §10.2, §10.3 (lists). **Preserved:** API list behaviour, CSV format.

**Pattern check before `/openspec-propose`:** the separate `IBreakdownReadModel` port above has no HE
precedent. HE puts list and export queries on the aggregate's own repository and returns DTO rows
(`IHazardousEventRepository` → `HazardousEventExportRow`). Default to HE's shape: `IDamagesRepository`
/ `ILossesRepository` / `IDisruptionRepository` with read methods only here, extended with writes by
6b-2 / 6c / 6d. Use a separate read-model port only if industry research shows a clear reason, and
record it in `design.md`.

### 🔷 6a-2 — SectorRelation create / update / upsert (G19, G20, G15)

> **2026-12-17:** the security fix this intent was written for is already on `dev` (`782d6246`; see the
> status column in the bounded-context doc). Revise the intent text at propose time: the slice keeps
> today's fixed behaviour rather than introducing it; G15 is still open.

**Branch:** `feature/ca-de-sector-relation-writes`

**Depends on:** 6a-1, 5b-2.

**From 3c:** the edit-form loader (`edit-sec.$disRecId+/_index.tsx`) uses `loadWritableParentRecord`,
because it refuses a locked record on page load today.

**Intent for `/openspec-propose`:**

```
Add the SectorRelation entity (sectorId, disasterRecordId, withDamage, damageCost +
currency, damageRecoveryCost + currency, withDisruption, withLosses, lossesCost + currency,
apiImportId; validation ported from disaster_record__sectors.ts validate()) and Create / Update /
Upsert use cases, then repoint the web save (edit-sec.$disRecId+/_index.tsx action, today
upsertRecord on dr with no transaction) and api+/sector-disaster-record-relation+/{add,update,
upsert,list,fields}. Every write: loadWritableParentRecord on the target record (closes G19: create
never checked record ownership; closes G20: update's tenant lookup was never awaited), then the
write and IEventCostProjection.recalculateForRecord in one transaction (totals unchanged). A move
to another record through the API update and upsert recalculates both records' events today
(disaster_record__sectors.ts:371-373), so the Update use case and Upsert's update path call the
port twice; the web save recalculates only the posted record.
Two concurrent moves between the same two records can deadlock, as today, so the spec must not
promise that both succeed. Behaviour change: the web save's
upsertRecord runs the upsert and the recalculation on dr outside any transaction
(disaster_record__sectors.ts:674-697), and the route swallows any error and redirects as on
success (edit-sec.$disRecId+/_index.tsx:191). After this slice both run in one transaction and an
error surfaces; check the web-form pin (cost-totals.test.ts:85) against it. apiImportId lookups
are tenant-scoped. API writes use the same domain status lock (decision 8), so the API now refuses
writes to locked records where today it succeeds. Field definitions (fieldsDef / fieldsDefApi) stay
on the legacy model because they still drive CSV and the API docs.
```

**Files touched:**

- `app/routes/$lang+/disaster-record+/edit-sec.$disRecId+/_index.tsx` (action/loader server side)
- `app/routes/$lang+/api+/sector-disaster-record-relation+/{add,update,upsert,list}.ts`
- `app/domains/disaster-events/domain/SectorRelation.ts` + test (new)
- `app/domains/disaster-events/application/use-cases/{Create,Update,Upsert,List}SectorRelation*.ts` + tests (new)
- `ISectorRelationRepository` / `DrizzleSectorRelationRepository.server.ts` (extended)

**Test tier:** unit; PGlite integration; real-DB: flip 0-early item 2 (G19, G20), totals unchanged
(item 4).

**Security closed:** G19, G20, G15 (sector-relation writes). **Preserved:** cost totals and validation.

### 🔷 6b-2 — Damages write side

> **2026-12-17:** the security fix this intent was written for is already on `dev` (`2c1e359a`, `782d6246` for G18; see the
> status column in the bounded-context doc). Revise the intent text at propose time: the slice keeps
> today's fixed behaviour rather than introducing it; G15 is still open and 0-early item 6 pins it.

**Branch:** `feature/ca-de-damages-writes`

**Depends on:** 6b-1, 5b-2.

**Intent for `/openspec-propose`:**

```
Add the Damages entity (pd*/td* fields, asset, sector, recordId, attachments JSONB, divisions and
geometry; validation ported from damages.ts validate()) and Create / Update / Delete / Get use
cases, then repoint edit-sub.$disRecId+/damages+/{edit.$id.tsx, delete.$id.tsx, $id.tsx,
csv-import.tsx} and api+/damage+/{add,update,upsert}. Every write: loadWritableParentRecord on the
record (closes G18: damagesCreate never checked that recordId belongs to the session tenant; closes
G15 for damages). Create and update recalculate costs through IEventCostProjection in the same
transaction, as today; a move calls the port for both records, as today (damages.ts:819-821).
Two concurrent moves between the same two records can deadlock, as today, so the spec must not
promise that both succeed. Damages
delete still doesn't (DEF-071 preserved). Attachments: keep the current
ContentRepeaterUploadFile flow and JSONB shape; verify server-side that stored attachment paths
cannot point outside the record's upload area (no client-supplied paths). CSV import keeps the
current column contract.
```

**Files touched:** the routes above; `domain/Damages.ts`, `application/use-cases/*Damages*.ts`,
`IDamagesRepository` + `DrizzleDamagesRepository.server.ts` (new); `DisasterEventsModule`. Pass 2
round 2 checks whether CSV import should split off (6d-1 lesson).

**Test tier:** unit; PGlite integration; real-DB: G18 flipped, existing damages route tests stay green.

**Security closed:** G18 (damages), G15 (damages). **Preserved:** DEF-071, cost totals, CSV contract.

### 🔷 6c — Losses write side · 🔷 6d — Disruption write side

**Branches:** `feature/ca-de-losses-writes`, `feature/ca-de-disruption-writes` · **Depend on:** 6b-1,
5b-2 · Two intents, same shape as 6b-2, one per table so each PR stays small.

```
Same as 6b-2 for the <losses | disruption> table: entity with validation ported from
models/<losses | disruption>.ts, Create / Update / Delete / Get use cases, repoint
edit-sub.$disRecId+/<losses | disruptions>+/{edit.$id.tsx, delete.$id.tsx, $id.tsx, csv-import.tsx}
and api+/<losses | disruption>+/{add,update,upsert}. Every write: loadWritableParentRecord (G15,
and G18 if 0g confirms create ignores the tenant). Cost recalculation exactly as today: disruption
create/update recalculate, and a disruption move calls the port for both records
(disruption.ts:621-623).
Two concurrent moves between the same two records can deadlock, as today, so the spec must not
promise that both succeed. Losses never does, deletes never do (DEF-071, preserved).
Attachments JSONB and CSV contract unchanged.
```

**Tier:** unit + PGlite + real-DB (existing losses / disruptions route tests stay green) ·
**Closes:** G15, G18 per table.

### 🔷 6e — NonEconomicLoss

**Branch:** `feature/ca-de-noneco-losses` · **Depends on:** 3c, 5b

**From 3c:** the edit-form loader (`non-economic-losses.$id+/_index.tsx`) uses
`loadWritableParentRecord`, because it refuses a locked record on page load today.

```
Add the NonEconomicLoss entity (from models/noneco_losses.ts) and Create / Update / Delete / List
use cases, repoint disaster-record+/non-economic-losses.$id+/{_index.tsx, delete.ts} and
api+/nonecolosses+/{add,update,upsert,list,fields}. delete.ts deletes in a GET loader today (G14):
it becomes a POST action and the link on the record page becomes a small POST form (same label
and styling, legacy UI otherwise untouched). Every write: loadWritableParentRecord (G15); API uses
the status-only lock (decision 8). Errors surface.
```

**Tier:** unit + PGlite + real-DB · **Closes:** G14 (noneco), G15.

### 🔷 6f-1 — HumanEffects · 🔷 6f-2 — HumanEffectsConfig

**Branches:** `feature/ca-de-human-effects`, `feature/ca-de-human-effects-config` · **Depend on:**
3c, 5b (6f-2 first: 6f-1 reads the config)

```
6f-2: HumanEffectsConfig aggregate (one per tenant, human_dsg_config) with get / save use cases;
repoint settings+/human-effects-dsg+/{_index.tsx, custom.tsx} (permission
EditHumanEffectsCustomDsg at the edge, unchanged).

6f-1: HumanEffects aggregate (one per record: human_dsg, deaths, injured, missing, affected,
displaced, human_category_presence) with Load / Save / Clear / DeleteAll use cases and CSV import /
export; repoint edit-sub.$disRecId+/human-effects+/{_index,load,save,clear,delete-all-data,
csv-import,csv-export} and api+/human-effects+/{list,save,clear,category-presence-save}. Every write:
loadWritableParentRecord (G15; save already refuses another tenant's record with 404, per 0d). DeleteAll
runs in ONE transaction and stops on the first failure (DEF-078 fixed: today one transaction per
table, failures ignored, category presence outside any transaction). Removes the inverted
model -> handler import (models/disaster_record.ts:29) because 4e's record delete calls the
use case port instead. Totals logic (models/human_effects/totals.ts) ported unchanged.
```

**Tier:** unit + PGlite + real-DB (existing `human-effects/*` tests stay green) · **Closes:** G15,
DEF-078.

### 🔷 6g — Assessment · 🔷 6h — Declaration · 🔷 6i — Response (DE sub-entities)

> **Phase 0 decision (2026-12-18):** 6g also fixes the assessment-sector replace data loss: validate sector ids first and replace in one transaction (0b finding).

**Branches:** `feature/ca-de-assessments`, `feature/ca-de-declarations`, `feature/ca-de-responses` ·
**Depend on:** 3a, 3c, 5a. 6g also adds `loadReadableParentEvent` / `loadWritableParentEvent` next to
3c's record functions (same rules: event in the tenant via `IDisasterEventRepository`, approval lock
via the approval-state reader); 6h and 6i reuse them.

```
One intent per sub-entity <assessment (+ sectors) | declaration | response>, each with its own
attachments table. Entity + port + use cases: List / Get / Create / Update / Delete for the JSON
API, plus ReplaceAllForEvent used by the DE form (7a), which keeps today's delete-all-and-recreate
behaviour. Repoint api+/disaster-event+/$disasterEventId+/<assessments | declarations |
responses>+/** and replace the near-copy <assessment | declaration | response>_api.server.ts
(note: api+/disaster-event+/assessments+/assessment_api.server.ts lives outside the
$disasterEventId folder). Parent event checked in the tenant and not approval-locked (G15; API uses
the status-only lock). Attachment files through IAttachmentStoragePort, written or removed only
after commit (today the attachment API removes the file before the row, with no transaction).
Assessment sectors read the shared sector reference data as today.
```

**Tier:** unit + PGlite + real-DB per intent · **Closes:** G15 per sub-entity; DEF-074 for
sub-entity attachments.

---

## Phase 7 — Root presentation, API and CSV (server side)

Repoint the DE and DR routes, JSON APIs and CSV import/export onto Phase 4's use cases, legacy UI kept.
Depends on Phase 6: the legacy DE form still saves assessments, declarations and responses in the same
submission (needs 6g–6i), and DR delete removes every child (needs 6a–6f).

Every intent below keeps the existing route file, URL, permission gate and response shape; only
the server side moves onto use cases. Each lists the legacy functions it stops calling (they stay
until 9b, so a revert is a rollback).

### 🔷 7a — DE create / edit action (the compose)

**Branch:** `feature/ca-de-compose-action` · **Depends on:** 4a-1..4a-3, 4f, 6g–6i, 5d

```
Repoint the action of disaster-event+/edit.$id.tsx (today formSave around one large save callback,
0b) onto the use cases, following HE 6c's pattern: guards first (EditData at the edge; the record
lock now checked in the action too, G15 — today only the loader checks it; workflow action role
via 4f, G22), then ONE transaction through ITransactionRunner composing Create/UpdateDisasterEvent
(4a-1), ReplaceAllForEvent for declarations, responses and assessments (6g–6i), the root's
attachments and links, SyncDisasterEventCausalLinks (4a-2) and SyncEventRecordLinks (4a-3). Any
failure, including a causality cycle, rolls back everything (DEF-047 fixed for DE). Files are
saved or removed only after commit (DEF-074 fixed). Then the workflow action, composed after
commit like HE's composeWorkflowAction.server.ts (decision 13; today it runs in the same
transaction): a failed workflow step leaves the saved event and shows the same flash-redirect HE
uses. Payload parsing, field names and redirects unchanged; legacy UI unchanged.
Stops calling: formSave for DE, the sync* helpers in the route file, disasterEventCreate/Update.
```

**Rollout (decision 12):** this is the 2,074-line route. The new action ships behind a server-side
switch that defaults to the legacy action; both run against the 0b characterization suite; the
default flips in a follow-up commit; the switch is removed in 9b. A smaller safety net than HE's
hidden route, since the UI and URL don't change.

**Tier:** unit (orchestration with fakes), PGlite, real-DB (0b flipped where fixed), Playwright E2E
for create / edit / cycle error · **Closes:** G6, G7, G15 (DE edit), G21/G23 (form), §10.5 (write),
DEF-047, DEF-074.

**From 3a (2026-12-22):** the form takes the domain date rule, approved change (a): it starts
accepting valid mixed-precision ranges such as `2026-05` to `2026`. Keep today's error field and
message (`endDate`, "End date cannot be before start date", `validate.ts:295-299`).

### 🔷 7b — DE detail, list and delete routes

**Branch:** `feature/ca-de-detail-list-delete-routes` · **Depends on:** 4b, 4c

```
Repoint disaster-event+/$id.tsx loader (GetDisasterEventById; public published-only behaviour and
the 401 without a session tenant kept), _layout.tsx list (ListDisasterEvents, same filters and
pagination) and delete.$id.tsx (DeleteDisasterEvent; DeleteDisasterEvent permission at the edge;
no approval guard, DEF-077 preserved). Stops calling: disasterEventById, getLinkedViewData and the
id-only child repository reads, disasterEventLayoutListing.
```

**Tier:** real-DB (existing detail / list tests green; the commented-out delete test replaced by
0a's) · **Closes:** §10.5 (read and write).

### 🔷 7c — DR create / edit, detail, list and delete routes

**Branch:** `feature/ca-de-record-routes` · **Depends on:** 4d, 4e, 4f, 6a–6f

```
Repoint disaster-record+/edit.$id.tsx (Create/UpdateDisasterRecord; lock checked in the action too,
G15; workflow action after commit as in 7a), $id.tsx (GetDisasterRecordById; child reads through
the parent, today id-only), _index.tsx (ListDisasterRecords; public published-only across tenants
kept, §10.7) and delete.$id.tsx (DeleteDisasterRecord: one transaction, DEF-069; server-side delete
rule, G24). The attachments JSONB is written inside the transaction with the tenant (today after
commit, by id). Stops calling: createOrUpdateAction, deleteAllDataByDisasterRecordId,
handlers/disaster_record.ts.
```

**Tier:** real-DB (existing `main/*` tests green, 0c flipped where fixed), Playwright E2E ·
**Closes:** G15 (DR edit), G23 (form), G24 (web), §10.5 (write), DEF-069.

### 🔷 7d — DE and DR JSON APIs

> **Phase 0 decision (2026-12-18):** also fix `api+/spatial-footprint-geojson.ts`, which fails on every call (`column "spatial_footprint" does not exist`) and breaks the map viewer's lazy loader (0f finding).

**Branch:** `feature/ca-de-json-apis` · **Depends on:** 4a-1, 4d, 4e, 6a-2

```
Repoint api+/disaster-event+/{list,add,update,upsert,fields,tags-sectors,csv-import-example} and
the event-level attachments API ($disasterEventId+/attachments+), and
api+/disaster-record+/{list,add,update,upsert,delete.$id,fields,csv-import-example} onto the use
cases. Response shapes stay as today (these are the existing v1 endpoints, not a new API). Tenant
only from the API key; approvalStatus no longer accepted (G23); writes use the status-only lock
(decision 8, G15); record delete uses the status-only delete rule (decision 11, G24). The DE update
path now writes an audit row (approved). The all-or-nothing batch behaviour of form_api.ts is kept.
api+/spatial-footprint-geojson.ts: removed if 0g confirms it reads the dropped column; otherwise
tenant-scoped.
```

**Tier:** real-DB API tests (new: there are none for the DR API today) · **Closes:** G15, G21,
G23, G24 (API), §10.5 (write: DR delete).

**From 3a (2026-12-22):**

- Adds `findIdByApiImportId` to `IDisasterEventRepository` and the 5a adapter (7e reuses it), and
  decides its empty-id rule.
- Decides how the per-attachment API reaches the root's attachments: single-row writes, plus the
  10 MB total that only it checks.
- Add, upsert and update take the date rule, approved change (b): they start refusing an end before
  the start when they set the dates. They still refuse empty dates.
- DEF-082's footprint-wipe fix for the API lands here.

### 🔷 7e — DE and DR CSV import / export

**Branch:** `feature/ca-de-csv` · **Depends on:** 4a-1, 4d

```
Repoint disaster-event+/{csv-import.tsx, csv-export.ts} and disaster-record+/{csv-import.tsx,
csv-export.ts} onto import / export use cases, following HE's 6d-1 CSV design (row results as
action data, row policy in the application layer). Import: the session tenant is the only tenant
(G21), the upsert matches import ids within the tenant only (§10.6 — today csv_import.ts:129 passes
the non-tenant lookup into the tenant slot), a file with an approvalStatus column is rejected
(G23, decision 14), the record lock applies to updated rows (G15).
Export: column set and order unchanged.
```

**Tier:** real-DB (0f flipped) · **Closes:** §10.6, G21, G23, G15 (CSV).

**From 3a (2026-12-22):**

- Adds `findExportRows` and `DisasterEventExportRow` to the port and the 5a adapter, with today's
  column set and order.
- CSV create and upsert take approved change (a); CSV update takes change (b).
- DEF-082's footprint-wipe fix for CSV lands here.

### 🔷 7f — File viewer, temp viewer, pre-upload and legacy picker

> **Phase 0 decision (2026-12-18):** also fix anonymous access to draft-event attachments: the viewer must check the owning record is published before serving a file to an anonymous visitor (0f finding). Also give temp files an owner: today a `temp_filename_prev` passed as a viewer link deletes any temp file in the tenant's folder, not only the user's own (0g finding).

**Branch:** `feature/ca-de-files-picker` · **Depends on:** 5d

```
For disaster-event+ and disaster-record+ {file-viewer, file-temp-viewer, file-pre-upload}.tsx and
disaster-event+/picker.tsx: confirm no session / tenant data is logged (the `const debug = true`
logging was already removed by `182494ff`, §10.8); serve files through IAttachmentStoragePort with the tenant and owning record checked
(follow HE 6i's attachment serving); picker.tsx posts to the app's own origin instead of "*"
(§10.8). No visible change for legitimate users.
```

**Tier:** unit + real-DB (cross-tenant file request refused) · **Closes:** §10.8.

### 🔷 7g — Approval actions on DE / DR detail pages

**Branch:** `feature/ca-de-detail-approval-actions` · **Depends on:** 4f

```
Repoint the actions of disaster-event+/$id.tsx and disaster-record+/$id.tsx
(processApprovalStatusActionService today) onto ProcessDisasterApprovalAction (4f): validate,
publish and return need data-validator or admin (G22); return needs a comment before anything
changes (approved); the approved-record rules run inside the transaction; e-mails after commit.
Stops calling: processApprovalStatusActionService, dataCollectionService and the
disaster{Event,Record}Service status updaters (kept until 9b; HE's legacy routes may still use the
shared parts).
```

**Tier:** real-DB (role matrix: data-collector refused, validator / admin allowed), unit ·
**Closes:** G22, §10.5 (write).

---

## Phase 8 — UI rebuild on the unified design system 🧱

**Gated on prototypes (decision 5)** from delta-feature-prototypes, cleared by the roadmap owner
before any Phase 8 intent is proposed. The final intent split depends on the prototypes;
provisional split, one screen per intent, each with Gate 9 visual parity:

| Intent | Screen             | Replaces                                                                                                  |
| ------ | ------------------ | --------------------------------------------------------------------------------------------------------- |
| 8a     | DE list            | `DisasterEventsPage.tsx` (1,003 lines), `list-page-disasterevents-filters.tsx`                            |
| 8b     | DE detail / review | `DisasterEventReviewStep.tsx` (1,235), `DisasterEventView`                                                |
| 8c     | DE form            | `DisasterEventForm.tsx` (5,441) — expect a further split by form section                                  |
| 8d     | DR list            | `listview.tsx`, `DisasterRecordsFilter.tsx`                                                               |
| 8e     | DR form + review   | `disaster-record/form.tsx` (748), `DisasterRecordReviewStep.tsx` (1,171)                                  |
| 8f     | DR child editors   | sector relations, damages / losses / disruption `formScreen` editors, noneco losses, human-effects editor |

Rules for every Phase 8 intent: `react-aria` design-system components from
`app/design-system/components/`, semantic tokens only, native `<select>` (DEF-068); **`fieldsDef`
stays on the models** because it still drives CSV and the API (copilot-instructions critical
constraint); no server-side change (Phases 6–7 already moved it).

---

## Phase 9 — Sign-off and cleanup

### ⬜ 9a — Sign-off gate

Coverage table fully mapped and green; every 0-early / 0a–0g test either still green (preserved
behaviour) or flipped by the intent that fixed it; Playwright E2E for DE and DR lifecycles;
`yarn tsc` clean.

### ⬜ 9b — Dead code removal

**Branch:** `chore/de-dr-legacy-removal`. Grep the whole repo before each removal. Remove: the DE part
of `models/event.ts` and the legacy `models/event/` folder (DEF-001); the superseded functions in
`models/{disaster_record,disaster_record__sectors,damages,losses,disruption,noneco_losses}.ts` and
`models/human_effects/*` **except `fieldsDef*`**, which stay; `handlers/disaster_record.ts`,
`handlers/human_effects.ts`, `handlers/events/disasterEventLayoutListing.ts`; DE/DR repositories in
`app/db/queries/` and the DE functions of `eventCausalityRepository.ts`; the near-copy
`routes/**.server.ts` API files; `services/disaster-event/*`; the 7a switch; the `Number()` line
that adds 0 in the cost calculator; `spatial-footprint-geojson.ts` if not already removed. Shared
legacy pieces still used by HE's legacy routes (`approvalWorkflowService.ts`, `formSave`, CSV
plumbing) are only trimmed of their DE/DR branches.

### ⬜ 9c — Hand-over

Post-cutover candidates to the register owner: DEF-070..073, DEF-075..077, DEF-079 (with the PM
answers on DEF-073 / DEF-077 if they exist by then).

---

## Dependency graph (phase-level)

```
Phase 0 (characterization + verify) ──┐
Phase 1 (scaffold) ───────────────────┴──► Phase 3 (shared domain core)
                                                   │
                                                   ▼
                                           Phase 4 (root use cases)
                                                   │
                                                   ▼
                                           Phase 5 (root repos + module)
                                                   │
                                                   ▼
                                       Phase 6 (child slices)
                                                   │
                                                   ▼
                                       Phase 7 (root routes, API, CSV —
                                         needs 6g–6i for DE edit, 6a–6f for DR delete)
                                                   │
                                                   ▼
                                       Phase 8 (UI rebuild — needs prototypes)
                                                   │
                                                   ▼
                                       Phase 9 (sign-off + cleanup)

Phase 2 and Phase M: empty (no schema change, no backfill).
```

---

## Coverage table

Every item maps to at least one phase; none may be left unmapped. Phase 0 characterizes all of them
first. The Phase 0 gate (0g) adds where each user operation is pinned; test paths are under
`tests/integration-realdb/routes/` unless marked PGlite (`tests/integration/routes/`). Security items
and their pinning tests are listed in `disaster-events-records-phase0-audit-findings.md`.

### User operations (from the inventory)

| Operation                                                                         | Phase             | Pinned by (Phase 0)                                                                                                                                                                         |
| --------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DE list / detail                                                                  | 4b, 7b, 8         | `disaster-event/{list,detail-access,$id}`                                                                                                                                                   |
| DE create / edit (compose: sub-entities, attachments, links, causality, DR links) | 4a-1..4a-3, 7a, 8 | `disaster-event/{create-update,edit-action-compose,edit-action-attachments,edit-action-lock,de-causality-tenant,legacy-parent-tenant,edit.$id}`                                             |
| DE linked-event / linked-record / area / footprint picker modals                  | 4a-2, 5c, 7a      | `disaster-event/picker-modals` (0g gate)                                                                                                                                                    |
| DE delete                                                                         | 4c, 7b            | `disaster-event/delete.$id`                                                                                                                                                                 |
| DE approval action                                                                | 4f, 7g            | `disaster-record/approval-workflow` (DE detail action, approved-record rule)                                                                                                                |
| DE CSV import / export                                                            | 7e                | `disaster-event/{csv-import-tenant,legacy-parent-tenant,cross-cutting-0f}`                                                                                                                  |
| DE JSON API (list/add/update/upsert/fields) + sub-resource APIs                   | 7d, 6g–6i         | `disaster-event/{sub-resource-api,sub-resource-api-by-id,legacy-parent-tenant,cross-cutting-0f}`, `api/de-dr-api-tenant`; `fields`: not testable (static field definitions, no tenant data) |
| DE file viewer / temp viewer / pre-upload, legacy picker                          | 7f                | `disaster-event/{cross-cutting-0f,file-routes}`, `disaster-record/file-pre-upload` (0g gate); legacy picker: `tests/dom/disaster-event-picker.dom.test.tsx`                                 |
| DR list / detail                                                                  | 4e, 7c, 8         | `disaster-record/{main/$id,main/_index,public-visibility}`                                                                                                                                  |
| DR create / edit (+ event link, JSONB attachments)                                | 4d, 7c, 8         | `disaster-record/{dr-create-update,dr-edit-action,main/edit.$id}`                                                                                                                           |
| DR delete                                                                         | 4e, 7c            | `disaster-record/{dr-delete,main/delete.$id}`                                                                                                                                               |
| DR approval action                                                                | 4f, 7g            | `disaster-record/{approval-workflow,approval-status-field}`                                                                                                                                 |
| DR CSV import / export, JSON API                                                  | 7d, 7e            | `disaster-event/csv-import-tenant` (DE + DR), `api/de-dr-api-tenant`                                                                                                                        |
| Child JSON readers: damage, losses, disruption lists                              | 6b-1              | `api/list-tenant-scoping`; PGlite `tenant-and-projection-boundaries`                                                                                                                        |
| Child JSON readers: noneco, human-effects                                         | 6e, 6f            | `disaster-record/{noneco-losses,human-effects-characterization}`                                                                                                                            |
| Spatial footprint GeoJSON API                                                     | 7d                | `api/spatial-footprint-geojson`                                                                                                                                                             |
| DR content picker (DE / sector / category)                                        | 7c                | PGlite `tenant-and-projection-boundaries`                                                                                                                                                   |
| Sector relations: delete                                                          | 6a-1              | `disaster-record/sector-relations/delete`; PGlite `tenant-and-projection-boundaries`                                                                                                        |
| Sector relations: create / edit / upsert (web + API)                              | 6a-2              | `disaster-record/cost-totals` (web form + API); PGlite `tenant-and-projection-boundaries`                                                                                                   |
| Damages / losses / disruption: list, CSV export                                   | 6b-1              | `disaster-record/damages/csv-export` and the `_index` tests; PGlite `tenant-and-projection-boundaries`                                                                                      |
| Damages / losses / disruption: view, edit, delete, CSV import, API writes         | 6b-2, 6c, 6d      | `disaster-record/{damages,losses,disruptions}/*`, `damages/edit-lock`, `disaster-record/cost-projection`; PGlite `tenant-and-projection-boundaries`                                         |
| Non-economic losses (create / edit / delete)                                      | 6e                | `disaster-record/noneco-losses`                                                                                                                                                             |
| Human effects (load / save / clear / delete-all / CSV), config                    | 6f-1, 6f-2        | `disaster-record/human-effects/*`, `disaster-record/{human-effects-characterization,human-effects-config}`                                                                                  |
| Analytics pages (`analytics+/disaster-events*`)                                   | Non-goal          | Non-goal; visibility and tenant checks pinned in `disaster-event/cross-cutting-0f`                                                                                                          |

### Security items (must-fix scope)

"Built in" is where the fix is coded; "closes at" is where it reaches production (decision 4: only a
repointed route ships a fix). For an item already fixed on `dev`, the slice keeps the fix.

| Item  | Built in | Closes at                                             | Status (2026-12-17 audit)                   |
| ----- | -------- | ----------------------------------------------------- | ------------------------------------------- |
| G6    | 4a-2, 5c | 7a (DE edit), 7d, 7e                                  | Open                                        |
| G7    | 4a-1     | 7a, 7d, 7e                                            | Open (confirmed)                            |
| G13   | 6a-1     | 6a-1                                                  | Fixed `782d6246`                            |
| G14   | 6a-1, 6e | 6a-1, 6e                                              | Sector delete fixed `782d6246`; noneco open |
| G15   | 3c       | 6a-1, 6a-2, 6b-2, 6c–6i, 7a (DE edit), 7c, 7d         | Open                                        |
| G18   | 3c       | 6b-2, 6c, 6d                                          | Fixed `2c1e359a`/`782d6246`                 |
| G19   | 3c       | 6a-2                                                  | Fixed `782d6246`                            |
| G20   | 3c       | 6a-2                                                  | Fixed `782d6246`                            |
| §10.2 | 6b-1     | 6b-1                                                  | Fixed `bfd39fad`                            |
| §10.3 | 3c       | 6b-1                                                  | Fixed `bfd39fad`                            |
| §10.5 | 4b, 4f   | 7a, 7b, 7c, 7d, 7g                                    | Open (structural)                           |
| §10.6 | 7e       | 7e                                                    | Fixed `2c1e359a`                            |
| §10.7 | n/a      | Not a gap: intended (published records may be public) | n/a                                         |
| §10.8 | 7f       | 7f                                                    | Debug fixed `182494ff`; `postMessage` open  |
| G21   | 4a-1, 4d | 7e (CSV), 7d (API)                                    | Fixed `2c1e359a`                            |
| G22   | 4f       | 7g                                                    | Open                                        |
| G23   | 4a-1, 4d | 7a, 7c, 7d, 7e                                        | Open (confirmed)                            |
| G24   | 4e       | 7c, 7d                                                | Open                                        |
| G25   | 4d       | 7c, 7d, 7e                                            | Open (found 2026-12-18)                     |

### Register rows

| Row          | Phase / disposition                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------- |
| DEF-001      | 9b (dead `models/event/`)                                                                                            |
| DEF-011      | Non-goal (no schema change)                                                                                          |
| DEF-013      | Non-goal (deferred schema option)                                                                                    |
| DEF-032      | 5a                                                                                                                   |
| DEF-046      | 4a-2, 5c (= G6)                                                                                                      |
| DEF-047      | 4a-2 + 7a for DE; 6b-2, 6c, 6d, 7c for DR (`formSave` defects)                                                       |
| DEF-048      | 4a-1                                                                                                                 |
| DEF-049      | Not in scope: DE/DR keep legacy approval columns (decision 6)                                                        |
| DEF-052      | Not in scope: DE/DR keep legacy approval columns (decision 6)                                                        |
| DEF-055      | Non-goal (legacy HIP columns kept)                                                                                   |
| DEF-062      | 8 (app-wide focus ring)                                                                                              |
| DEF-068      | Not DE/DR (HE UI); Phase 8 follows the same design system                                                            |
| DEF-069      | 4e, 7c (one transaction)                                                                                             |
| DEF-070..073 | Preserved; 9c                                                                                                        |
| DEF-074      | 4a-1 (root), 6g–6i (sub-entities); closes at 7a                                                                      |
| DEF-075..077 | Preserved; 9c                                                                                                        |
| DEF-078      | 6f-1 (one transaction)                                                                                               |
| DEF-079      | Preserved; 9c                                                                                                        |
| DEF-082      | 7a (DE omitted-field wipe); 7c also fixes the DR attachments-field wipe                                              |
| DEF-085      | Extended by 3d to cover the approval rules' race (`ca-de-approval-rules` design D11); trigger unchanged, fires at 4f |
| DEF-086      | 3a keeps DE's date rule; one shared rule at HE 7f                                                                    |

### Aggregates (from the ER map)

| Aggregate / service               | Phase                     |
| --------------------------------- | ------------------------- |
| DisasterEvent                     | 3a, 4, 5a                 |
| DisasterRecord                    | 3b, 4, 5b                 |
| DisasterEventAssessment           | 6g                        |
| DisasterEventDeclaration          | 6h                        |
| DisasterEventResponse             | 6i                        |
| Damages / Losses / Disruption     | 6b-1 (read), 6b-2, 6c, 6d |
| NonEconomicLoss                   | 6e                        |
| SectorRelation                    | 6a-1, 6a-2                |
| HumanEffects / HumanEffectsConfig | 6f-1, 6f-2                |
| Parent-record checks              | 3c                        |
| Approval rules                    | 3d                        |
| Event cost projection             | 3e                        |

---

## Open questions for Pass 2

1. PM answers for DEF-073 (draft records in cost totals) and DEF-077 (deleting approved events). Not
   blocking; they only shape the post-cutover list.
2. Prototypes: design team, cleared by the roadmap owner before Phase 8 starts.
