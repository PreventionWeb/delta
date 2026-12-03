# Proposal

## Why

Audit log entries in `audit_logs` (`old_values` and `new_values`) for `hazardous_event` currently only serialize the flat `hazardous_event` columns (plus `attachments` and three unused legacy arrays `hazardDriverIds`, `fieldValues`, `customFieldValues`) and run *before* child-table writes. As a result, edits to geographic footprints (`hazardous_event_spatial_observation`), parent causal links (`hazardous_event_causality`), and initial workflow status (`workflow_instance`) are invisible in `audit_logs`, and `Update` rows dump 25 unchanged fields instead of a readable diff.

## What Changes

- Introduce a pure application-layer audit snapshot & diff builder (`buildHazardousEventAuditSnapshot` and `diffAuditSnapshots`) in `app/domains/hazardous-events/application/auditSnapshot.ts` that:
  - Omits unused legacy fields (`hazardDriverIds`, `fieldValues`, `customFieldValues`) from audit payloads.
  - Includes child-table state: `causeId`, `causalityExplanation`, `spatialObservation` (`{ id, divisionIds, geometryCount } | null`), and `workflowStatus`.
  - Computes changed-key diffs (`{ oldValues, newValues }`) for update operations so only modified keys are stored in `audit_logs`.
- Move `auditLogPort.record()` to the end of the database transaction (`tx`) in `CreateHazardousEventUseCase` and `UpdateHazardousEventUseCase` so causal-edge, spatial-observation, and initial workflow-instance writes are captured atomically in the same transaction.
- Update `DeleteHazardousEventUseCase` to include pre-delete child-table state (`causeId`, `causalityExplanation`, `spatialObservation`) in `oldValues` while omitting unused legacy arrays.
- Update `RecordSpatialObservationUseCase` to capture the previous latest spatial observation (`{ id, divisionIds, geometryCount } | null`) in `oldValues` alongside the newly recorded observation in `newValues` when writing an audit entry.

**DB Migration:** None required (`audit_logs.old_values` and `audit_logs.new_values` are already `jsonb`).
**UI Classification:** `non-visual` (no React or UI component changes).
**Test Approach:** Unit tests (`auditSnapshot.test.ts`, `CreateHazardousEvent.test.ts`, `UpdateHazardousEvent.test.ts`, `DeleteHazardousEvent.test.ts`, `RecordSpatialObservation.test.ts`) and integration tests (`tests/integration/domains/hazardous-events/HazardousEventsController.test.ts`).

## Capabilities

### New Capabilities

- `hazardous-event-audit-log-enrichment`: Enriched, noise-free `audit_logs` snapshots and changed-key update diffs for Hazardous Events covering core fields, attachments, spatial observations, causal links, and workflow status.

### Modified Capabilities

<!-- None: existing use-case capabilities remain backward-compatible; this capability specifies the enriched audit payload contract. -->

## Impact

- `app/domains/hazardous-events/application/auditSnapshot.ts` *(new)* — pure snapshot builder and changed-key diff helper.
- `app/domains/hazardous-events/application/auditSnapshot.test.ts` *(new)* — unit tests for snapshot shaping and deep equality diffing.
- `app/domains/hazardous-events/application/use-cases/CreateHazardousEvent.ts` — move `auditLogPort.record()` after hip crosswalk, workflow init, causal edge, and spatial observation inside `tx`, using the enriched snapshot.
- `app/domains/hazardous-events/application/use-cases/UpdateHazardousEvent.ts` — read prior causal edge and prior current spatial observation before mutating, move `auditLogPort.record()` after all child writes inside `tx`, and record changed-key diffs only.
- `app/domains/hazardous-events/application/use-cases/DeleteHazardousEvent.ts` — capture pre-delete causal edge and current spatial observation in `oldValues` using the enriched snapshot.
- `app/domains/hazardous-events/application/use-cases/RecordSpatialObservation.ts` — read previous latest spatial observation before saving and pass `{ id, divisionIds, geometryCount } | null` as `oldValues` and `{ id, divisionIds, geometryCount }` as `newValues`.
- `app/domains/hazardous-events/application/use-cases/CreateHazardousEvent.test.ts`, `UpdateHazardousEvent.test.ts`, `DeleteHazardousEvent.test.ts`, `RecordSpatialObservation.test.ts` — update call-order and `auditLogPort.record` payload assertions.
- `tests/integration/domains/hazardous-events/HazardousEventsController.test.ts` — verify enriched `old_values`/`new_values` (including changed-key diffs on `PUT` and prior observation in `old_values` on `POST /:id/spatial-observations`).
