# Design

## Metadata

```yaml
ui-classification: non-visual
design-system:
  repository: https://github.com/unisdr/delta-design
  version-or-tag: v0.7.5
  commit: 6a4628c
feature-prototype:
  repository: https://github.com/unisdr/delta-feature-prototypes
  path: not-applicable
  commit: not-applicable
  status: not-required
  exception-reason: "Domain entity and port only; no UI."
```

## Context

See proposal.md for the motivation and the sizing. What shapes the design:

- `disaster_event` (`app/drizzle/schema/disasterEventTable.ts:33-144`) has 57 columns. Of these, 46
  go on the entity. The approval status and the submitted, validated and published attribution
  (`app/utils/drizzleUtil.ts:47-72`) and the four `*_calc` columns (`disasterEventTable.ts:98-123`) do
  not (roadmap decision 6 and 3e).
- `country_accounts_id` is nullable (`disasterEventTable.ts:41`), as on `disaster_records`, so 3b D6
  applies: a row with no tenant is not found.
- The root's parts live in four tables, all cascading on delete: `disaster_event_division` (unique
  per event and division, `disasterEventDivisionTable.ts:20-25`), `disaster_event_geom`,
  `disaster_event_attachment` and `disaster_event_link`.
- `disaster_event.id` is also the primary key of an `event` row (`disasterEventTable.ts:47-49`,
  `eventTable.ts:9-13`).
- HE is the reference for structure, naming and errors. The merged 3b, 3c and 3e set the DE
  conventions: structure-only `rehydrate()` (3b D1), one `NotFoundError` for missing and other-tenant
  ids (3b), and the argument rule (3e D2).

## Goals / Non-Goals

**Goals:**

- An entity and port that 4a-1, 4b, 4c and 6g–6i can use as they are, and that 5a can implement on
  the existing tables.
- Every stored row loads. Apart from the approved date rule (D2), no entry point accepts or refuses
  anything it does not accept or refuse today.

**Non-Goals:**

- Anything listed under "Not in this change" in proposal.md.
- No effect on the Form-CSV-API pipeline: `fieldsDef`, `fieldsDefApi` and their parsing are untouched,
  and 7a, 7d and 7e keep them (roadmap 7a: "Payload parsing, field names and redirects unchanged").

## Types added

All in `domain/DisasterEvent.ts` unless noted. Every interface has property signatures only (D13).

- `DisasterEventProps`: 46 scalar fields and four collections, all `readonly`:
  - identity and references: `id: string`, `tenantId: string`, `hazardousEventId`,
    `disasterEventId` (the legacy parent) and `recordingOrganizationId`, each `string | null`;
    `hipHazardId`, `hipClusterId`, `hipTypeId`: `string | null`;
  - names and ids: `nationalDisasterId`, `otherId1`, `otherId2`, `otherId3`, `nameNational`, `glide`,
    `nameGlobalOrRegional`: `string`;
  - dates: `startDate`, `endDate`: `string`; `startDateTime`, `endDateTime`, `startDateLocal`,
    `endDateLocal`: `string | null`; `durationDays: number | null`;
  - warning and source: `hadOfficialWarningOrWeatherAdvisory: boolean`,
    `officialWarningAffectedAreas: string`, `dataSource: string`;
  - effects and response: `nonEconomicLosses`, `responseOperationsDescription`,
    `humanitarianNeedsDescription`: `string`; `effectsTotalUsd`, `damagesSubtotalLocalCurrency`,
    `lossesSubtotalUSD`, `responseOperationsCostsLocalCurrency`, `responseCostTotalLocalCurrency`,
    `responseCostTotalUSD`, `humanitarianNeedsLocalCurrency`, `humanitarianNeedsUSD`: `string | null`
    (`numeric` columns are read as strings);
  - cost overrides: `rehabilitationCostsLocalCurrencyOverride`, `repairCostsLocalCurrencyOverride`,
    `replacementCostsLocalCurrencyOverride`, `recoveryNeedsLocalCurrencyOverride`: `string | null`;
  - import and legacy: `apiImportId: string | null`, `legacyData: unknown`;
  - attribution: `createdByUserId`, `updatedByUserId`: `string | null`; `createdAt: Date`,
    `updatedAt: Date | null`;
  - parts: `divisionIds: readonly string[]`, `geometries: readonly DisasterEventGeometryProps[]`,
    `attachments: readonly DisasterEventAttachmentProps[]`, `links: readonly DisasterEventLinkProps[]`.
- `GeoJsonGeometry` (type alias): `{ readonly type: string; readonly [key: string]: unknown }`.
- `DisasterEventGeometryProps`: `title: string | null`, `geometry: GeoJsonGeometry`.
- `DisasterEventAttachmentProps`: `id`, `fileKey`, `fileName`, `fileType`: `string`; `fileSize: number`.
- `DisasterEventLinkProps`: `id: string`, `url: string`, `title: string | null`.
- `DisasterEvent` (class): private constructor, `static create(props)`, `static rehydrate(props)`,
  one getter per field. It imports only `ValidationError` from `~/shared/errors` and
  `./DisasterEventDates`.
- `domain/DisasterEventDates.ts`, three pure exported functions (D2). It imports only
  `ValidationError` and the two normalisers from `~/domains/shared/domain/flexibleDateFormat`, the
  shared kernel HE's entity also imports (`HazardousEvent.ts:2-6`); not another bounded context.
  - `isValidDisasterEventDate(value: string): boolean`;
  - `assertDisasterEventDateFormat(value: string, fieldName: "startDate" | "endDate"): void`;
  - `assertDisasterEventDateOrder(startDate: string, endDate: string): void`.
- `IDisasterEventRepository` (interface, `application/ports/IDisasterEventRepository.ts`): five
  methods (D7). It imports `DisasterEvent` and `Tx` as types only.
- `DisasterEventUpdateParts` (interface, same file): `readonly attachments: boolean`,
  `readonly links: boolean` (D10).

## Decisions

### D1. DE has no model-level validation; the entity takes the date rule and nothing else

The brief and the roadmap point at `validate` in `models/event.ts`, but that function
(`event.ts:528-599`) takes `HazardousEventFields` and is called only by `hazardousEventCreate`
(`event.ts:606`). No DE path calls it, so its HIP-triplet and record-originator rules are not DE rules.
The DE model functions check only the hazardous event's tenant and the session tenant
(`event.ts:1844-1883`, `:1950-1988`, `:2080-2131`). These checks belong to the use cases (4a-1), as
already decided.

Every other DE rule is `fieldsDef` parsing (`disastereventform.tsx:89-427`). Each entry point runs it
differently:

| Rule                             | Web form (`form.ts:258`) | CSV create, upsert (`form_csv.ts:72`, `:237`) | CSV update (`form_csv.ts:149`) | JSON API (`form_api.ts:102`, `:224`, `:365`) |
| -------------------------------- | ------------------------ | --------------------------------------------- | ------------------------------ | -------------------------------------------- |
| End date not before start date   | yes                      | yes                                           | **no**                         | **no**                                       |
| Date format, `""` allowed        | yes                      | yes                                           | yes                            | **no, `""` refused** (`validate.ts:456-466`) |
| Money format, safe integer, uuid | after trim               | after trim                                    | after trim                     | untrimmed                                    |

The date rows are now one domain rule, by the human's decision (D2). The other rows stay at the
entry points: any one of them in the entity would tighten or loosen at least one path. 7a, 7d and
7e move them unchanged, and each entry point keeps its own empty-date rule (the JSON API still
refuses `""`).

Besides the date rule, the entity has one rule: no duplicate division ids. Both factories apply it.
It mirrors the table's unique constraint (roadmap invariant 3), so no stored row can break it and
`rehydrate()` stays safe for every row. Today the same input already fails: the route keeps
duplicate selections (`edit.$id.tsx:306-361`), and the model inserts one row per item
(`event.ts:226-235`). That is a plain insert with no conflict handling
(`disasterEventDivisionRepository.ts:49-55`), which raises a raw unique violation. The outcome stays
a refusal; only the error type changes.

**Alternative rejected:** HE's pattern, with all of the legacy `validate` in `create()`
(`HazardousEvent.ts:312-378`). HE moved its own legacy `validate` into the domain. DE has no such
function to move.

### D2. One date rule for every path that sets dates (option B, decided 2026-12-22)

`startDate` and `endDate` are `text NOT NULL DEFAULT ''` (`disasterEventTable.ts:65-69`) holding
`YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as ADR-002 describes. The entity keeps them as strings. The rule
below decides which values it accepts when they are set. `startDateTime`, `endDateTime`,
`startDateLocal` and `endDateLocal` are not covered: they are `time` and free-text columns, which
PostgreSQL alone checks today (`validate.ts:621-626`).

**Format: DE's current rule, ported unchanged.** `isValidDisasterEventDate` is a copy of
`isValidDateFormat` (`app/utils/date.ts:191-213`), the function every DE path applies today
(`validate.ts:456-466`, `:568-577`). It accepts `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, years 0000–9999 and
real calendar days only. It is copied, not imported, because the domain must not depend on
`app/utils`.

HE's `isValidFlexibleDateFormat` (`flexibleDateFormat.ts:1-11`) is not used, because it disagrees
twice:

- it refuses a bare year outside 1900–2100, such as `"1883"`, which DE accepts;
- it accepts an impossible day, such as `"2026-02-30"`, which DE refuses because it round-trips the
  date.

DEF-086 tracks unifying the two.

**Order: HE's comparison.** `assertDisasterEventDateOrder` refuses when the start's earliest day is
after the end's latest day. This reuses `normalizeFlexibleDateFloor` and
`normalizeFlexibleDateCeiling` (`flexibleDateFormat.ts:14-30`), as HE does
(`HazardousEvent.ts:351-361`). Equal dates are allowed. Both normalisers give zero-padded
`YYYY-MM-DD`, so a string comparison orders them correctly. The check is skipped when either date is
`""` or fails the format rule: an empty date has no order, and a malformed one is the format check's
job.

**When it applies:**

- **`create()`**, for a new event: the format rule on each non-empty date, then the order rule.
- **`rehydrate()`:** never. It stays structure-only, so every stored row loads (D3). DEF-029 is
  preserved: a stored non-padded value such as `"2026-9-1"` still loads.
- **An update (4a-1):** the use case calls `assertDisasterEventDateFormat` on each date the command
  sets, and `assertDisasterEventDateOrder` on the resulting pair. It calls neither when the command
  sets no date. An update can therefore never fail because of an old stored pair it did not change.
  A stored malformed date that the command leaves alone also skips the order check.
- **Empty dates:** the entity accepts `""` for either date. Each entry point keeps its own
  empty-date rule; the JSON API still refuses `""` (`validate.ts:456-466`).

**Behaviour changes (approved).** Each slice applies them when it repoints its path:

| Change                                                               | Paths                                                                                               | Slice  |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| (a) Starts accepting valid mixed-precision ranges it wrongly refuses | web form (`form.ts:258`), CSV create and upsert (`form_csv.ts:72`, `:237`)                          | 7a, 7e |
| (b) Starts refusing an end before the start when it sets the dates   | JSON API add, upsert and update (`form_api.ts:102`, `:224`, `:365`), CSV update (`form_csv.ts:149`) | 7d, 7e |

The examples for (a) are `"2026-05"` to `"2026"` and `"2026-05-20"` to `"2026-05"`. Today
`validateDateRange` compares the start of both periods (`validate.ts:270-292`), so it refuses both.
The coordinator's probe of 31 date variants through the real validators (2026-12-22) confirms (a)
and (b). It also shows that every path accepts bare years 0000–9999 and `"1883-08-27"`, and refuses
unpadded, timestamp, slash and word formats and impossible days. Those rows do not change.

The refusal message changes too. Today the form shows "End date cannot be before start date" on
`endDate` (`validate.ts:295-299`). The domain throws `ValidationError` "startDate must not be later
than endDate". 7a keeps today's field and message when it maps the error.

**Older data cannot break.**

- Stored rows load through `rehydrate()`, which skips the date rule.
- An update that sets no date skips it too.
- The web form posts both dates on every save (`fieldsDef` holds both), so it re-checks the stored
  pair today. The new rule is strictly looser than today's order check there. It refuses only when
  the end's latest day is before the start's earliest day. The end's latest day is never before its
  earliest day, so the old check refused every such pair too. The format rule is the same function.
- On the JSON API and CSV update, a new refusal needs a caller who sets a date and leaves the
  resulting pair out of order. That is change (b).

**Known edge, kept as is.** For `"0000-02"` the ceiling is `"0000-02-28"`: JavaScript maps year 0 to
1900 in `new Date(year, month, 0)` (`flexibleDateFormat.ts:26`), and 1900 is not a leap year. So
`"0000-02-29"` to `"0000-02"` is refused, though year 0 is a leap year in the proleptic calendar.
Verified with the real functions on 2026-12-22. Today's rule refuses the same pair, so nothing
changes. Year 0000 is not a real event date.

### D3. `rehydrate()` checks structure only; `create()` adds the date rule

Both factories run the same structure checks, the HE crash-prevention set (`HazardousEvent.ts:98-122`)
plus 3b's tenant check:

- `id` and `tenantId`: a non-empty string (3b D2, same message);
- `createdAt`: a valid `Date`; `updatedAt`: `null` or a valid `Date` (HE's round-2 fix,
  `HazardousEvent.ts:325-334`);
- each collection: an array of objects, with each item field of its declared type (D5);
- no duplicate division id (D1). It mirrors a unique constraint, so no stored row can break it.

The other 42 scalar fields are not type-checked at runtime. HE guards only its required strings
(HE entity design D10). DE has no required scalar besides `id` and `tenantId`, and the 5a adapter's
row types fix each field's type at compile time.

`create()` adds the date rule (D2), and only `create()` does.

**4a-1 must not rebuild an updated event through `create()`.** That would apply the date rule to a
stored pair the command did not change, and an old out-of-order or malformed pair would then block an
unrelated edit (the DEF-065 trap, 3b D1). 4a-1 builds the updated event with `rehydrate()` from the
stored props merged with the command, and calls the date functions only for the dates the command
sets (D2). The structure checks, the duplicate-division rule included, run either way.

### D4. Only uuid references turn `""` into `null`

`hazardousEventId`, `disasterEventId`, `recordingOrganizationId`, `createdByUserId` and
`updatedByUserId` become `null` when given `null`, `undefined` or `""`. This is the 3b D3 rule. A uuid
column cannot hold `""`. The form turns `""` into `null` (`validate.ts:578-581`) and the JSON API
refuses it (`validate.ts:371-381`), so no entry point can tell the difference.

These fields are kept exactly as given:

- **The HIP ids** are `text` columns. The JSON API passes `""` through (`validate.ts:467-476`), and the
  foreign key then refuses it. Normalising here would turn that refusal into a save.
- **`apiImportId`** is free text under a tenant-unique constraint (`disasterEventTable.ts:129-132`),
  so `""` and `null` are different stored values.
- **`startDateLocal` and `endDateLocal`** are nullable text, so `""` and `null` are both stored.

### D5. The parts are typed collections, always complete

HE models children as typed collections on the root (`HazardousEvent.ts:43-48`). DE does the same:

- **`divisionIds`:** division ids only. The division names and shapes shown in the form are read-model
  data for 4b (`event.ts:241-349`).
- **`geometries`:** a GeoJSON geometry object with a string `type`, and an optional title. Turning a
  footprint item (Feature, FeatureCollection) into a geometry is form parsing (`event.ts:120-166`).
  4a-1 or 7a moves it. Geometries carry no id, because every save deletes and recreates them
  (`event.ts:181-207`).
- **`attachments`:** the `disaster_event_attachment` metadata. The id is always a string: kept rows keep
  theirs (`edit.$id.tsx:1044-1053`), and the caller gives a new one a fresh id, as HE's use case does
  for the event (`CreateHazardousEvent.ts:148`). File moves are not modelled (DEF-074, 4a-1).
- **`links`:** id, URL and title. The id is read by the detail and edit loaders
  (`$id.tsx:562-606`, `edit.$id.tsx:1954`) and used as the UI key (`DisasterEventLink.tsx:35`,
  `:168`), so the entity keeps it. A form save recreates every link with a new id (pinned by
  `edit-action-compose.test.ts:298`); 4a-1 does the same by giving each posted link a fresh id.

The item fields are checked for type only. The non-empty file key and name, and a URL that parses,
are filtered by the form (`edit.$id.tsx:600-627`, `:1122-1125`) or refused by the attachments API
(`attachments_api.server.ts:109-113`). Checking them in `create()` would also refuse stored rows that
an update carries forward (D3).

**Absent versus empty (DEF-082):** a collection is always the full set, and `[]` means none. The
entity has no "unchanged" state. Today three field groups behave differently when the request omits
them:

- the footprint is cleared: `event.ts:181-188` always deletes it, pinned by
  `create-update.test.ts:315` and `csv-import-tenant.test.ts:285`. DEF-082 now names this, with the
  fix at 7d for the API and 7e for CSV; `update` preserves it until then;
- the root attachments and links are kept: `edit.$id.tsx:1038`, `:1069` and `:1136`, pinned by
  `edit-action-compose.test.ts:337`;
- sub-entities, record links and causal links are deleted (DEF-082). None of these is on this entity.

The entity can represent all three outcomes, and `update`'s parts flag (D10) lets the second one
leave the rows untouched, not just equal. DEF-082 is not fixed here, and nothing here changes it.

### D6. What stays off the entity

- The approval status and the submitted, validated and published attribution (decision 6).
- The four `*_calc` columns (3e).
- The `event` row's `name` and `description`, which DE never writes (`event.ts:1887-1890`).

As in 3b D4, the factories copy fields by name, so a full database row does not carry these columns
into the entity.

### D7. Five port methods, each with a consumer

| Method                              | Consumer (roadmap line)                                                                                | `tx`     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------ | -------- |
| `findById(id, tenantId, tx?)`       | 4a-1 update loads the event (`:790`); 4b get (`:844`); 4c loads before deleting                        | optional |
| `existsInTenant(id, tenantId, tx?)` | 4a-1 legacy-parent check, G7 (`:793-794`); 6g–6i parent event (`:1375-1377`); 7d attachments API scope | optional |
| `insert(entity, tx)`                | 4a-1 create (`:790-791`)                                                                               | required |
| `update(entity, parts, tx)`         | 4a-1 update                                                                                            | required |
| `delete(id, tenantId, tx)`          | 4c (`:862-864`)                                                                                        | required |

`existsInTenant` replaces today's `existsByIdAndCountryAccountsId`. The sub-resource APIs already
call it (`attachments_api.server.ts:122`, `assessment_api.server.ts:122`,
`declaration_api.server.ts:126`, `response_api.server.ts:121`). Using it spares those checks a load
of all four parts.

3d does not need the port: its rules are pure functions over inputs that use cases load (roadmap
`:745-746`).

Dropped as speculative (proposal.md): `findAll`, `countAll`, `findIdByApiImportId`, `findExportRows`
and `findByIdForUpdate`. On `findByIdForUpdate`: an API or CSV update is partial today (`form_api.ts:365-371`,
`form_csv.ts:149`, `allowPartial`). If 4a-1 loads the event, merges the command and writes every
field, it can overwrite a concurrent update's change to another column, which today's partial
`UPDATE` keeps. 4a-1 can avoid that by locking the row, and adds `findByIdForUpdate` then.

### D8. The argument rule, and each difference from HE

The 3e D2 rule applies: ids, then `tenantId`, then `tx` last; `tx?` for a read that may run alone, and
`tx` for a write. `insert` and `update` take the tenant from the entity, as HE does
(`IHazardousEventRepository.ts:70`), because the entity's `tenantId` is always set (D3).

What follows HE: `insert` and `update` resolve the stored event, read back through `tx` as `findById`
would return it (HE: `IHazardousEventRepository.ts:71`, `:76-81`). 4a-1 needs that stored state for
its audit row, which today records the row the write returned (`event.ts:1917`, `:2048`). After D12
the stored divisions can differ from the entity passed in.

Deliberate differences from `IHazardousEventRepository`, each because DE's behaviour today differs:

- **Required `tx` on writes:** HE's `insert`, `update` and `delete` take `tx?`. The 7a compose saves
  everything in one transaction (roadmap `:1415-1418`), so a write outside it is a caller bug the type
  should catch. As 3e D2 notes, `Tx` includes `Dr`, so the type does not stop a caller passing `dr`.
- **No optimistic locking:** HE's `update` takes `expectedUpdatedAt` and rejects with
  `ConcurrentModificationError` (`IHazardousEventRepository.ts:73-81`). DE's update is a plain write
  today (`event.ts:2022-2034`), so DE's `update` rejects with `NotFoundError` only when the event is
  not in the tenant. The check would refuse concurrent saves that succeed today.
- **A required parts flag instead of HE's optional `replaceAttachments`** (D10). HE defaults to
  replacing (`IHazardousEventRepository.ts:45-48`). DE leaves the attachments and links untouched in
  more cases, so the caller states it every time.
- **`delete` rejects when no row matches;** HE's resolves (`IHazardousEventRepository.ts:93`). The
  reason is in D11.
- **No conflict mapping and no reason constants** (HE: `IHazardousEventRepository.ts:36-43`). A
  duplicate import id and a blocked delete reject with the database error, as today. 4a-1 and 4c
  decide what the user sees.
- **`delete` keeps the `event` row** (D11).

### D9. `insert` writes the `event` row first, with the entity's id

Today the `event` row is inserted with no values and its generated id becomes the disaster event's id
(`event.ts:1887-1904`), pinned by `create-update.test.ts:145`. With the entity, the caller generates
the id (HE: `CreateHazardousEvent.ts:148`). `insert` writes `event` with that id and empty name and
description, as HE's adapter does (`DrizzleHazardousEventRepository.server.ts:751`). It then writes
`disaster_event` and the parts, all through `tx`. The stored result is the same: a random UUID shared
by both rows.

`insert` writes no approval column and no `*_calc` column. They take their defaults: `draft` and null.
Today the form can set the status on create (G23, open). 4a-1 closes that, and the approved change
means the port never accepts a status.

### D10. `update` writes what the entity owns, and nothing else

`update` finds the row by the entity's id and tenant. When no row matches, it rejects with
`NotFoundError`. It stores every root field except `id`, `tenantId`, `createdAt` and
`createdByUserId`. The legacy form update never writes those either: they are not in `fieldsDef`.

It always replaces the geometries and division ids, as today's model update does (`event.ts:181-188`,
`:2036-2040`, `:2154-2158`). That includes an API or CSV update, which clears the footprint today
(pinned, D5).

The attachments and links follow `parts: DisasterEventUpdateParts`, a required argument:

- **`false`:** `update` neither deletes nor writes a row of that part. This is today's outcome when the
  request omits the field (`edit.$id.tsx:1038`, `:1069`, `:1136`) and for every API and CSV update.
  It also keeps a row that another transaction adds meanwhile, for example through the attachments
  API. HE added `replaceAttachments` for the same race
  (`2026-12-09-ca-he-attachment-stability-and-concurrency` design D1).
- **`true`:** `update` syncs that part by id. It removes the stored rows whose id the entity no longer
  holds, inserts the new ones and leaves the rest untouched, as `edit.$id.tsx:1049-1053` and
  `:1127-1131` do. For links, the form path passes all-new ids, so every link is recreated, as today.

**Alternative rejected:** a full sync of every part on every update. A partial update would then
recreate links it never touched, with new ids and creation times (the edit loader orders by
`created_at`, `disasterEventLinkRepository.ts:16-27`). It would also delete an attachment that the
attachments API added concurrently.

It never writes a `*_calc` or approval column. A concurrent cost recalculation (3e) therefore keeps
its totals whatever the commit order, as today: the form's update payload has no `*_calc` field.

Two concurrent updates of the same event: the last to commit wins on every field `update` stores, as
today (no locking, D8).

`updatedAt` is stored from the entity. Today the database clock sets it (`event.ts:2026`); 4a-1 passes
the current time. The difference is the clock source only.

### D11. `delete` removes the event row only, and leaves `event` (DEF-075)

`delete` removes the `disaster_event` row by id and tenant through `tx`. Its parts, sub-entities and
`event_causality` rows cascade, pinned by `delete.$id.test.ts:316` and `:380`.

It does not:

- delete the `event` row. That preserves DEF-075, pinned by `delete.$id.test.ts:291`. HE's adapter
  and the unused `disasterEventDelete` do delete it
  (`DrizzleHazardousEventRepository.server.ts:962`, `event.ts:2432`);
- delete validation assignments or rejections, or unlink records. 4c does that through other ports,
  as the route does (`delete.$id.tsx:79-98`);
- map errors. A foreign-key failure, for a legacy parent (DEF-076) or another tenant's linked record,
  rejects with the database error and deletes nothing. 4c decides any mapping.

When no row matches, `delete` rejects with `NotFoundError`. **Behaviour shift, reachable only through
a race:** today the route throws a 500 after its transaction commits (`delete.$id.tsx:100-102`), so
the validation-row deletes and the unlinks stay. With the port, 4c's transaction rolls them back. No
caller uses the port yet, so no current behaviour changes.

### D12. Division ids outside the tenant are not stored

`insert` and `update` store only the division ids that belong to the event's tenant. Any other id is
left out and the save continues. Today the route drops another tenant's ids
(`edit.$id.tsx:297-301`, pinned by `edit-action-compose.test.ts:410`). The model drops unknown ids
(`event.ts:220-232`). The API and CSV cannot send a footprint at all, because `fieldsDefApi` has no
`spatialFootprint` (`disastereventform.tsx:413-427`). So the rule changes nothing observable, and it
moves the tenant check the roadmap gives 5a into the port's contract. The roadmap's "today: id only"
in 5a is true of the model function, not of any live path.

**Alternative rejected:** refusing the save with `ValidationError`. Today an unknown id is dropped, not
refused.

### D13. Tests, and a mutation scope that avoids DEF-041

- **`DisasterEventDates.test.ts`:** unit tests for the three date functions, co-located. They cover
  every date scenario of the entity spec, plus the format rule's boundaries: years 0000 and 9999,
  29 February in leap and common years, months 00 and 13, padding, whitespace and time suffixes.
  These pin the port as unchanged from `isValidDateFormat`.
- **`DisasterEvent.test.ts`:** unit tests for every entity scenario, co-located as in 3b. A shared
  valid-props builder keeps the 46-field fixture in one place. The date cases there check only that
  `create()` applies the rule and `rehydrate()` does not.
- **The port:** no test, as in 3b D5 and 3e D5. It is a type-only interface; `yarn tsc` checks its
  shape. Its scenarios are a contract on 5a, which tests them first against PGlite.
- **Mutation testing:** `test-quality-auditor` runs on `DisasterEvent.ts` and `DisasterEventDates.ts`
  only. Stryker crashes on a class `implements` clause and on an interface method signature
  (DEF-041), so:
  - neither file has an `implements` clause. `DisasterEvent.ts`'s interfaces have property
    signatures only, as `DisasterRecord.ts` (already mutation-tested in 3b), and
    `DisasterEventDates.ts` has no interface;
  - the port, all method signatures, is outside the scope and has no runtime code anyway.
  - A generic type-parameter declaration (for example `function f<T extends object>`) also crashes
    the instrumenter, from the same root cause as DEF-041 (found 2026-12-22), so neither file declares
    one.
  - Per the standing decision, any further Stryker limitation is noted here, not registered.

### D14. Immutability

As in HE (`HazardousEvent.ts:284-301`, `:464-479`):

- `private readonly props`, getters and no setters;
- the dates are cloned in and out;
- the collections are array-copied in and out.

Items and `legacyData` are not deep-cloned, as in HE: the spec guards against array mutation, not
against changes to an item's properties. `Object.freeze` is not used.

### D15. No concurrency scenario for the entity

The entity holds no shared mutable state. The port's concurrency scenarios (D10, duplicate
`apiImportId` inserts, and two concurrent deletes of one event, where one resolves and the other
rejects with `NotFoundError`) are contracts on the database, tested in 5a.

## Risks / Trade-offs

- [The tenant contract is written down but not proven until 5a] → proposal.md says so, and task 6.1
  adds this change's scenarios to 5a's test list.
- [The trimmed port is smaller than the roadmap's, so later intents reopen it] → 4b runs before 5a,
  so its list methods reach 5a. 7d and 7e come after 5a: each extends the port and the 5a adapter
  itself, and grows by that much. HE's 6d-1 grew this way. Task 6.1 records each addition, so
  7d and 7e size it at propose time.
- [4a-1 forgets the date rule on an update that sets dates, or applies it through `create()` to an
  unchanged pair] → the entity spec states the obligation (requirement "An update applies the date
  rule only to the dates it sets"), and task 6.1 writes it into 4a-1.
- [A slice repoints its path without the date change and keeps today's order check] → task 6.1
  adds a note to 7a, 7d and 7e naming change (a) or (b) for that path.
- [The other field rules stay path-specific, so a future caller could skip them] → 7a, 7d and 7e
  keep each path's parsing. Unifying them is a behaviour change outside this intent.
- [A per-attachment write (the attachments API, `attachments_api.server.ts:188-251`, with a 10 MB
  total that only that path checks, `:131-165`) is not a whole-root save] → 7d decides between a
  round trip through the aggregate and its own small port, as HE did
  (`IHazardousEventAttachmentRepository.ts`). Task 6.1 notes it.

## Open Questions

None. Decided by the human on 2026-12-22:

- **Scope:** the trimmed single PR, five port methods. The moved methods are recorded for 4a-1, 4b,
  7d and 7e in task 6.1.
- **Dates:** option B (D2), an approved behaviour change. No register row is needed for the order
  inconsistency: the rule removes it on every path that sets dates. DEF-086 tracks unifying DE's
  format rule with HE's later.
- **The footprint wipe** is now named in DEF-082, to be fixed at 7d for the API and 7e for CSV. This
  change preserves it (D5, D10).
- **4a-1's partial-update concurrency (D7):** 4a-1 adds `findByIdForUpdate` if it writes merged values
  (task 6.1).
