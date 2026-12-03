# Tasks

## 1. Audit Snapshot & Diff Helper (TDD)

- [x] 1.1 Create `app/domains/hazardous-events/application/auditSnapshot.test.ts` covering:
  - `buildHazardousEventAuditSnapshot` omits `hazardDriverIds`, `fieldValues`, `customFieldValues` and includes `causeId`, `causalityExplanation`, `spatialObservation`, `workflowStatus`
  - `toSpatialObservationAuditSummary` maps `{ id, divisionIds, geometries }` to `{ id, divisionIds, geometryCount }` and handles `null`
  - `diffAuditSnapshots` returns only changed keys in `oldValues` and `newValues`, including nested `attachments` and `spatialObservation` changes
- [x] 1.2 Implement `app/domains/hazardous-events/application/auditSnapshot.ts` and verify `auditSnapshot.test.ts` passes

## 2. Enrich Use-Case Audit Logging

- [x] 2.1 Update `CreateHazardousEventUseCase` (`CreateHazardousEvent.ts`) to move `auditLogPort.record` after workflow init, causal edge, and spatial observation inside `tx`, recording `buildHazardousEventAuditSnapshot`
- [x] 2.2 Update `UpdateHazardousEventUseCase` (`UpdateHazardousEvent.ts`) to read prior causal edge + current spatial observation, move `auditLogPort.record` after all child writes inside `tx`, and record `diffAuditSnapshots(before, after)`
- [x] 2.3 Update `DeleteHazardousEventUseCase` (`DeleteHazardousEvent.ts`) to read pre-delete causal edge + current spatial observation and record `buildHazardousEventAuditSnapshot` in `oldValues`
- [x] 2.4 Update `RecordSpatialObservationUseCase` (`RecordSpatialObservation.ts`) to read previous current spatial observation before saving when `auditAction` is set, recording `{ id, divisionIds, geometryCount } | null` in `oldValues` and `{ id, divisionIds, geometryCount }` in `newValues`

## 3. Update Unit & Integration Tests

- [x] 3.1 Update `CreateHazardousEvent.test.ts`, `UpdateHazardousEvent.test.ts`, `DeleteHazardousEvent.test.ts`, and `RecordSpatialObservation.test.ts` for new call order, enriched snapshots, and update diffs
- [x] 3.2 Update `tests/integration/domains/hazardous-events/HazardousEventsController.test.ts` (`API Audit Logging`) to assert:
  - `API: Create hazardous event` omits unused arrays and includes `workflowStatus: "DRAFT"`, `causeId`, `spatialObservation`
  - `API: Update hazardous event` stores only changed keys in `old_values` and `new_values`
  - `API: Record spatial observation` stores `null` on first observation and the prior `{ id, divisionIds, geometryCount }` in `old_values` on subsequent observations

## 4. Verification & Archive

- [x] 4.1 Run `npx prettier --check` on all modified/created files
- [x] 4.2 Run `yarn tsc` (0 errors)
- [x] 4.3 Run unit tests (`auditSnapshot.test.ts`, `CreateHazardousEvent.test.ts`, `UpdateHazardousEvent.test.ts`, `DeleteHazardousEvent.test.ts`, `RecordSpatialObservation.test.ts`) and integration tests (`HazardousEventsController.test.ts`)
- [ ] 4.4 Archive OpenSpec change via `/opsx:archive` before raising PR
