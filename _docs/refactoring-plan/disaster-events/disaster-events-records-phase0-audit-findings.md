# Disaster Events + Disaster Records Phase 0 — Audit Findings

Companion to `disaster-events-records-refactoring-roadmap.md` (Phase 0: 0-early and 0a–0g). It
records what the characterization tests found: confirmed security gaps, behaviour gaps, bugs, test
infrastructure problems and dead code, each with the test that pins it and the intent that deals
with it. The roadmap's 0g section keeps the running list; this document is the reviewed summary.

Every pin records today's behaviour. A test name containing "insecure, current behaviour" pins a
known gap; the intent named in it flips the pin when it fixes the gap. Nothing here changes
production code.

---

## Summary

- **Real-DB tier (`yarn test:run3`):** from 37 of 231 failing (2026-12-14) to green, with the
  characterization pins added on top (67 files, 541 tests at the end of 0f, plus the 0g pins).
- **Security list:** the tenant-scoping commits of 2026-11-27 had already fixed G13, G14 (sector
  delete), G18–G21, §10.2, §10.3 and §10.6 before Phase 0 started (2026-12-17 audit). Phase 0 pins
  those fixes so the slices keep them, and pins every gap still open as insecure current behaviour.
- **New issues found:** one live bug (the spatial-footprint map loader), two data-loss paths
  (DEF-082 and the assessment-sector replace), one visibility inconsistency (§10.7, analytics vs
  detail pages), one anonymous-read exposure (draft-event attachments), and a test-infrastructure
  leak that makes many older route tests bypass real auth.

## Security items after Phase 0

| Item                                                                        | Status                                                 | Pinned by                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G6 DE↔DE causal links accept another tenant's event (and cycles through it) | Open                                                   | `disaster-event/de-causality-tenant.test.ts`                                                                                                                                                                                                                                   |
| G7 legacy parent accepts another tenant's event (form, API, CSV)            | Open                                                   | `disaster-event/legacy-parent-tenant.test.ts`                                                                                                                                                                                                                                  |
| G13 / G14 sector-relation delete scope and GET                              | Fixed (`782d6246`)                                     | `disaster-record/sector-relations/delete.test.ts`; PGlite `tenant-and-projection-boundaries.test.ts`                                                                                                                                                                           |
| G14 non-economic-losses delete runs on GET, errors swallowed                | Open                                                   | `disaster-record/noneco-losses.test.ts`                                                                                                                                                                                                                                        |
| G15 approval lock not enforced on save                                      | Open                                                   | `disaster-event/edit-action-lock.test.ts`, `disaster-record/dr-edit-action.test.ts`, `disaster-record/damages/edit-lock.test.ts`, `noneco-losses.test.ts` (API), `human-effects-characterization.test.ts`, `disaster-event/root-api-csv-lock.test.ts` (root DE/DR API and CSV) |
| G18–G20 breakdown create, sector-relation add / update ownership            | Fixed (`2c1e359a`, `782d6246`)                         | PGlite `tenant-and-projection-boundaries.test.ts`                                                                                                                                                                                                                              |
| G21 CSV create takes the tenant from the file                               | Fixed (`2c1e359a`)                                     | `disaster-event/csv-import-tenant.test.ts`                                                                                                                                                                                                                                     |
| G22 approval actions need only `EditData`                                   | Open                                                   | `disaster-record/approval-workflow.test.ts`                                                                                                                                                                                                                                    |
| G23 `approvalStatus` is a plain field (form, API, CSV)                      | Open                                                   | `disaster-record/approval-status-field.test.ts`, `disaster-event/de-approval-status-field.test.ts` (DE)                                                                                                                                                                        |
| G24 DR delete ignores the role / status delete rule                         | Open                                                   | `disaster-record/dr-delete.test.ts`                                                                                                                                                                                                                                            |
| G25 DR save accepts another tenant's division ids                           | Open (fixed in 4d)                                     | `disaster-record/dr-division-tenant.test.ts`                                                                                                                                                                                                                                   |
| §10.2 / §10.3 breakdown export and lists                                    | Fixed (`bfd39fad`)                                     | PGlite `tenant-and-projection-boundaries.test.ts`; `api/list-tenant-scoping.test.ts`                                                                                                                                                                                           |
| §10.5 id-only `disasterEventById` and updaters                              | Open (structural; callers check the tenant afterwards) | not pinned on its own                                                                                                                                                                                                                                                          |
| §10.6 CSV import-id lookup across tenants                                   | Fixed (`2c1e359a`)                                     | `disaster-event/csv-import-tenant.test.ts`                                                                                                                                                                                                                                     |
| §10.7 public visibility                                                     | See "Visibility" below                                 | `disaster-event/detail-access.test.ts`, `disaster-event/list.test.ts`, `disaster-event/cross-cutting-0f.test.ts`, `disaster-record/public-visibility.test.ts`                                                                                                                  |
| §10.8 file-viewer logging / picker `postMessage(…, "*")`                    | Logging fixed (`182494ff`); `postMessage` open         | `disaster-event/cross-cutting-0f.test.ts`; `tests/dom/disaster-event-picker.dom.test.tsx`                                                                                                                                                                                      |

Paths are under `tests/integration-realdb/routes/` unless shown otherwise.

---

## 0-early — legacy failures and the early-track pins

- **The 37 real-DB failures were drift, not gaps:** fixtures defaulting to `published` against the
  edit lock (15), tenant mismatches now 403 rather than 401 (5), `formSave` turning the update 404
  into a generic form error (6, **DEF-047**) and settings/assets drift (11).
- **The early security track was dropped** (decision 7): its targets were already fixed on `dev`.
- **Cost totals and the lock rule** got exact-value pins (`cost-totals.test.ts`,
  `tests/unit/frontend/user/canEditDataCollectionRecord.test.ts`).

## 0a — DE core

- **Create / update:** the audit write is not awaited and only runs with a user id; `oldValues` is
  `{id}` only; the JSON API writes no audit row.
- **Delete:** no status guard (**DEF-077**), the `event` row stays (**DEF-075**), an FK failure
  rolls everything back with a raw error (**DEF-076**, confirmed: not a `Response`, so the user sees
  a generic 500).
- **New:** a record of **another tenant** linked to the DE also blocks the delete on the FK, because
  only this tenant's records are unlinked. Tenant delete (0f) fails the same way.
- **Plan corrections:** without a tenant cookie the detail and list routes redirect (302) to
  `select-instance`; the 401 branch is only reachable with auth stubbed. An unknown id on delete
  throws `Error("Id is invalid")`, so its 404 branch is unreachable.

## 0b — DE compose and sub-entities

- **Save order** is as the roadmap lists; declarations, responses, assessments and links are
  recreated on every save.
- **DEF-047 confirmed:** on a DE↔DE cycle the save returns `ok:false` but the earlier writes
  (name, sub-entities, links, HE causality) are committed.
- **DEF-074 confirmed:** a rollback restores attachment rows but not files.
- **Data loss (DEF-082, new register row):** a request that omits a sub-entity or link field
  deletes that data, because every such field defaults to `"[]"`. Fix planned at **7a**.
- **Data loss (new):** replacing assessment sectors with an unknown sector id deletes the existing
  sectors, then fails on the FK; with no transaction they stay deleted.
- **Other:** one foreign DR fails the whole save; list routes for responses, assessments and
  declarations return 200 with `[]` for a foreign event (only DE attachments return 404); deleting a
  response, assessment or declaration leaves its attachment files on disk; the three nested
  attachment modules are near-identical copies.

## 0c — DR core and approval

- **Approval paths disagree (G22):** `submit-publish` through the edit form is admin-only; the
  detail-page action has no role check at all.
- **API delete has no role at all (G24):** any key of the tenant deletes a published record.
- **G23:** a data-collector setting `published` gets a raw `Error` (500), not a form error; the API
  and CSV set any status.
- **Approval side effects:** assignment rows are written outside the transaction and emails are
  sent before the commit; a return with an empty comment changes the status and then fails.
- **Other:** a DR save without the attachments field wipes the JSONB `attachments` (the DEF-082
  pattern); DR validation has no linked-event rule (only the DE side checks); every DR save creates
  an empty `disaster-record/<id>/` upload folder; **DEF-069** confirmed (human-effect rows stay
  deleted after a later failure).

## 0d — Remaining DR children

- **Non-economic losses:** the lock is enforced on the web routes only; the API add, update and
  upsert write to locked records. The GET delete's `else → 404` branch is unreachable (a bad id
  throws first).
- **Human effects:** **DEF-078** confirmed (a table's `{ok:false}` is ignored; partial clears stay
  committed; the presence delete runs outside any transaction). **Bug:** the presence flag is always
  `true` after a save that changes data (the loop reads array rows by field name; its comment says
  the opposite).
- **Schema drift:** `categories.name_old` is NOT NULL in the database but missing from the Drizzle
  schema (migration `20260109060059`, drop commented out), so a Drizzle insert into `categories`
  fails.
- **Plan correction:** human-effects save already refuses another tenant's record (roadmap 6f-1
  corrected).

## 0e — Cost projection

| Trigger                                | Recalculates the linked event?                                               |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| DR create (model, API)                 | **No** — a new record only reaches the totals after a later change           |
| DR update without re-link              | Yes                                                                          |
| Unlink (model) / re-link (API)         | Old event stale, new event recalculated (**DEF-072**); the API cannot unlink |
| DR delete                              | **No** (**DEF-070**)                                                         |
| Damages / disruption delete            | **No** (**DEF-071**, pinned in 0-early)                                      |
| Disruption update, moving a disruption | Yes, both events                                                             |
| Losses create / update / delete        | Never; the calculator ignores losses                                         |

Drafts are counted and records are summed (**DEF-073**). The calculator has no tenant filter (a
foreign record pointing at the event would count; the models refuse to create one). Recovery counts
only through a sector relation. The calculator's comment wrongly says `Number()` gives NaN (it gives
0). Register corrections for the review: disruption update does recalculate; DEF-072 overstates the
API.

## 0f — CSV, API and cross-cutting

- **Fixes confirmed:** CSV import matches import ids within the session tenant and takes the tenant
  from the session (§10.6, G21); DR API routes are tenant-scoped; exports are tenant-scoped.
- **Live bug:** `api+/spatial-footprint-geojson.ts` is called by
  `app/components/SpatialFootprintsMapViewer.tsx` and is tenant-scoped, but every complete request
  fails with `column "spatial_footprint" does not exist` (500). The PGlite pin for it likely passes
  only because that test schema still has the column (unverified).
- **Tenant clone is partial:** events, records, record links and disruptions are copied; a DE's
  responses, geometry, assessments, declarations and divisions are not. **Tenant delete** leaves
  shared `event` rows behind.
- **Footprint wipe:** a DE update without a footprint deletes the geometry through the web form, the
  API, CSV and the API upsert's update branch; that branch also writes no audit row.
- **Other:** HE's `countReferencingDisasterEvents` counts every tenant's events; the analytics page
  returns 403 for another tenant's event while the sector analytics route returns 404.

## 0g gate — picker modals and file routes

The coverage gate found seven DE edit picker modals, the DE temp viewer and both pre-upload routes
without tests; they are now pinned (`disaster-event/picker-modals.test.ts`, `file-routes.test.ts`,
`disaster-record/file-pre-upload.test.ts`).

- **Pickers are tenant-scoped and read-only:** every candidate list and search shows only the
  session tenant's events, records and divisions; the five modal actions only search and write
  nothing. Every modal needs `EditData`; the temp viewer needs `ViewData` and is never public.
- **The parent event in the URL is never checked:** another tenant's id, an unknown id or a locked
  id all return the session tenant's list. Read-only, so low risk.
- **G25 — DR save accepts another tenant's division ids (confirmed in scope 2026-12-18; fixed in 4d, closes at 7c/7d/7e):** the DR save checks only that
  each division id exists (`app/backend.server/models/disaster_record.ts`,
  `inArray(divisionTable.id, …)` with no tenant filter); the DE save drops foreign divisions. The DR
  records picker then shows the foreign division's name. Pinned by `disaster-record/dr-division-tenant.test.ts`.
- **G6 in the pickers:** the ancestor and descendant walks stop at another tenant's event, so a cycle
  through it is still offered. These pins insert the causality rows directly, so they will not flip
  when 4a-2/7a reject foreign links; that intent must also change the walk or retire them.
- **Temp files have no owner within a tenant (decided 2026-12-18: fixed in 7f):** a `temp_filename_prev` given as a viewer link deletes
  any temp file in the tenant's folder, not only the user's own (another tenant's file is not
  reachable). The bare-filename fallback deletes nothing, so it is effectively dead code.

---

## Cross-cutting findings

- **Test infrastructure: older route tests bypass real auth.** Importing
  `tests/integration-realdb/test-helpers.ts` turns on its pass-through auth and `logAudit` mocks for
  the whole test file, even without calling `setupSessionMocks`. Route tests that import it never
  exercise the real permission and tenant checks. The Phase 0 pins of permission, visibility and
  tenant checks on the request path use mock-free fixtures (`disaster-event/characterization-helpers.ts`).
  Three files keep stubbed session mocks (`de-causality-tenant`, `legacy-parent-tenant`,
  `edit-action-lock`): their gaps are about the payload, not the role, and their database
  assertions are real. Two existing human-effects save
  tests send `data: {}` and test nothing; the shared `deleteDisasterRecordChildren` cleanup misses
  `noneco_losses`, `human_dsg` and the five human-effects data tables.
- **Cross-tenant links block deletes:** wherever another tenant's record points at an event, both
  DE delete and tenant delete fail on the FK. No model creates such a link today, but nothing in the
  database prevents one.
- **Status codes are inconsistent** for "another tenant's item": 401, 403 and 404 all occur across
  DE/DR routes; the slices should settle on one (3c proposes 404).

## Visibility (§10.7)

- **Detail pages:** an anonymous visitor sees a DE only when it is **published** (others: 404
  "Permission denied, item is private").
- **Analytics:** several queries deliberately count **validated and published** records
  (`IN ('published', 'validated')`), so public analytics include validated records that the detail
  pages would not show. Both rules are coded on purpose; which one is intended is a product decision.
- **Attachments:** the DE file viewer serves any file in a public tenant's folder to an anonymous
  visitor who knows the file name, including a draft event's attachments.
- **DR detail and list (0g):** the same rule as DE: an anonymous visitor sees **published** records
  only (validated, waiting, needs-revision and draft give 404 "Permission denied, item is private");
  with the tenant setting off, both redirect to login. The human-effects and non-economic-losses
  readers need `EditData`, so nothing leaks through them (`disaster-record/public-visibility.test.ts`).

## Dead and duplicate code (verified 2026-12-18)

- `app/backend.server/models/event/` (**DEF-001**): no `app/` code imports it; the only reference
  is one PGlite test import (`tenant-and-projection-boundaries.test.ts` uses
  `hazardous_event_get.ts`). Its `disaster_event_create_update.ts` diverges from `models/event.ts`.
- `DisasterEventForm` in `app/frontend/events/disastereventform.tsx`: not imported anywhere (only
  `route`, `fieldsDefApi` and `DisasterEventView` from that file are used).
- `disasterEventDelete` in `models/event.ts`: no production caller; only the old `node:test` file
  `app/backend.server/models/disaster_event_test.ts` uses it. It would also delete the `event` row,
  unlike the live delete.

## Decisions (2026-12-18)

1. **§10.7 analytics:** keep today's behaviour. Public analytics keep counting validated and
   published records; the detail pages keep showing published only. Analytics is a non-goal of this
   refactor.
2. **Draft-event attachments readable anonymously:** fixed in **7f** (file viewers), which must check
   the owning record's status for anonymous access.
3. **Spatial-footprint map loader (500 on every call):** fixed in **7d**.
4. **Assessment-sector replace data loss:** fixed in **6g** (the replace runs as one transaction and
   validates sector ids first). No register row.

Items 2 and 3 stay live on production until those intents ship.

## Register review (0g)

Every row of the deferred-items register was checked against the code on 2026-12-18 (59 → 54 rows).
No row was fully fixed. Changes:

- **Deleted as obsolete:** DEF-003 (E2E harness instability; its trigger, HE 0e's remaining scope,
  can no longer fire, and the two remaining intermittent HE E2E flakes are tracked in the DE/DR
  roadmap), DEF-008 (analytics rewrite; analytics is out of scope in every domain, decision
  2026-12-14, and `getEffectDetails` cannot be called), DEF-010 (direct publish; settled by HE
  roadmap decision 9, PM, 2026-09-01: direct publish is legitimate).
- **Merged:** DEF-056 and the HE part of DEF-062 into DEF-068 (HE UI upgrade); DEF-081 into DEF-047
  (one "`formSave` defects" row). DEF-062 keeps only the app-wide focus-ring cause.
- **Recategorised:** DEF-047, DEF-069, DEF-074, DEF-078 D → B (now fixed by named DE/DR intents);
  DEF-043 B → D; DEF-011, DEF-049, DEF-052, DEF-055 C → D with triggers that can still fire.
- **HE Phase M complete (2026-12-18):** DEF-050 stays (code fix still needed); DEF-061 and DEF-065
  narrow to what the still-live legacy HE routes keep producing until the HE clean-up phase.
- Wording, stale line numbers and dangling references fixed throughout.

## Action items for the refactor plan

| Finding                                                                      | Where it lands                                                      |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| DEF-082 partial-save wipe; DR attachments field wipe                         | 7a (DE), 7c (DR)                                                    |
| Assessment-sector replace data loss (decided: 6g); orphaned sub-entity files | 6g–6i                                                               |
| G6 incl. cycles through a foreign event                                      | 4a-2 / 5c, closes at 7a                                             |
| G22 approval role checks on both paths                                       | 4f, closes at 7g                                                    |
| Cost triggers (create, delete, unlink)                                       | 3e: preserved unless the PM decides otherwise (DEF-070..073)        |
| Human-effects presence flag bug                                              | 6f-1                                                                |
| `categories.name_old` schema drift                                           | Shared schema owner; blocks Drizzle inserts into `categories`       |
| Test helpers' auth-bypass leak                                               | Test infrastructure; fix before Phase 3 tests rely on those helpers |
| Tenant clone partial / delete leaves `event` rows                            | `countryAccountService` owner; outside DE/DR scope                  |
| Draft-event attachments readable anonymously                                 | 7f (decided)                                                        |
| Spatial-footprint map loader 500                                             | 7d (decided)                                                        |
| §10.7 analytics counting validated records                                   | Kept as today (decided); analytics is a non-goal                    |
| Dead code above                                                              | 9b                                                                  |
