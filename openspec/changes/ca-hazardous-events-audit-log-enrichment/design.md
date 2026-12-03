# Design

## Context

`audit_logs` stores `old_values` and `new_values` as `jsonb` columns for `table_name = "hazardous_event"`. Currently:
1. `CreateHazardousEventUseCase`, `UpdateHazardousEventUseCase`, and `DeleteHazardousEventUseCase` pass `mapHazardousEventFields(event)` directly to `auditLogPort.record()`.
2. `mapHazardousEventFields()` includes 3 unused legacy collections (`hazardDriverIds`, `fieldValues`, `customFieldValues`) and omits child-table state stored outside the `HazardousEvent` entity (`hazardous_event_causality`, `hazardous_event_spatial_observation`, and `workflow_instance`).
3. `auditLogPort.record()` executes *before* `initializeWorkflowInstanceUseCase`, `saveEdge`/`applyCausalEdgeChange`, and `recordSpatialObservationUseCase`, so child mutations are not yet persisted when the audit row is written.
4. `RecordSpatialObservationUseCase` passes `oldValues: null` and full `geometries` arrays to `auditLogPort.record()`.

## Decisions

### Decision 1: Dedicated Pure Audit Snapshot & Diff Module (`application/auditSnapshot.ts`)
- Keep `mapHazardousEventFields()` in `HazardousEventDto.ts` unchanged so DTO mappers and existing non-audit consumers are unaffected.
- Add `app/domains/hazardous-events/application/auditSnapshot.ts` with:
  - `SpatialObservationAuditSummary`: `{ id: string; divisionIds: readonly string[]; geometryCount: number }`.
  - `toSpatialObservationAuditSummary(obs: { id: string; divisionIds: readonly string[]; geometries: readonly unknown[] } | null): SpatialObservationAuditSummary | null`.
  - `HazardousEventAuditSnapshot`: all core `mapHazardousEventFields()` fields **except** `hazardDriverIds`, `fieldValues`, `customFieldValues`, **plus** `causeId: string | null`, `causalityExplanation: string | null`, `spatialObservation: SpatialObservationAuditSummary | null`, and `workflowStatus: Status | null`.
  - `buildHazardousEventAuditSnapshot(event, extras)` — pure function returning `HazardousEventAuditSnapshot`.
  - `diffAuditSnapshots(before, after)` — pure function comparing each key via deterministic structural equality (`JSON.stringify` on normalized plain JSON values), returning `{ oldValues: Partial<HazardousEventAuditSnapshot>, newValues: Partial<HazardousEventAuditSnapshot> }` containing only keys that changed.

### Decision 2: Compact Spatial Observation Summary in `audit_logs`
- Store `{ id, divisionIds, geometryCount }` instead of raw GeoJSON `geometries` arrays in `audit_logs`.
- Rationale: GeoJSON polygons can be hundreds of KB; `hazardous_event_spatial_observation` is already an append-only history table keyed by `id`, so storing `id` + `divisionIds` + `geometryCount` keeps `audit_logs` fast and readable while linking directly to the exact historical geometry row.

### Decision 3: Transaction Ordering in `CreateHazardousEvent` & `UpdateHazardousEvent`
- Move `auditLogPort.record(..., tx)` to run **after** `hipCrosswalkPort.stamp`, `initializeWorkflowInstanceUseCase` (on Create), `saveEdge`/`applyCausalEdgeChange`, and `recordSpatialObservationUseCase`, still inside the same `tx` (and before `deleteAttachmentFiles` on Update).
- On `UpdateHazardousEvent`:
  - Read `previousCause = await this.causalChainRepository.findCauseEdge(existingEvent.id, tx)` and `previousSpatial = await this.hazardousEventRepository.findCurrentSpatialObservation(existingEvent.id, command.tenantId, tx)` before child writes.
  - After child writes, compute `nextCause` (from `causeAction`, `cause`, `command.causalityExplanation`, or `previousCause` when `unchanged`) and `nextSpatial = savedSpatialObservation ?? previousSpatial`.
  - Compute `diffAuditSnapshots(beforeSnapshot, afterSnapshot)` and pass `{ oldValues, newValues }` to `auditLogPort.record(..., tx)`.
- On `DeleteHazardousEvent`:
  - Read `previousCause = await this.causalChainRepository.findCauseEdge(command.id, tx)` and `previousSpatial = await this.hazardousEventRepository.findCurrentSpatialObservation(command.id, command.tenantId, tx)` before `delete()`, and pass `buildHazardousEventAuditSnapshot(locked, { ... })` as `oldValues`.

### Decision 4: Prior Spatial Observation in `RecordSpatialObservationUseCase`
- Only when `command.auditAction && command.actingUserId && this.auditLogPort`, read `previousObservation = await this.hazardousEventRepository.findCurrentSpatialObservation(command.hazardousEventId, command.tenantId, command.tx)` **before** `saveSpatialObservation(...)`.
- Record `oldValues: toSpatialObservationAuditSummary(previousObservation)` and `newValues: toSpatialObservationAuditSummary(dto)`.
- When `RecordSpatialObservationUseCase` is called internally by `Create`/`UpdateHazardousEventUseCase` (where `auditAction` is omitted), no extra read or duplicate audit write occurs.

## Risks / Trade-offs
- Existing unit tests in `CreateHazardousEvent.test.ts`, `UpdateHazardousEvent.test.ts`, and `DeleteHazardousEvent.test.ts` assert the exact `callLog` order (where `auditLogPort.record` previously appeared immediately after `insert`/`update`) and assert `mapHazardousEventFields()` equality. These tests must be updated to reflect the new end-of-transaction order and enriched/diffed payloads.
- If a no-op `Update` only touches `updatedAt`, `old_values` and `new_values` will contain `{ updatedAt, updatedByUserId }` (never empty `{}` unless timestamps are identical).
