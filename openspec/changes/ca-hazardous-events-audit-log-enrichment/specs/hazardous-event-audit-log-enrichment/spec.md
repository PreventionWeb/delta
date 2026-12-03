# Spec Delta

## Purpose

Defines the enriched, noise-free `audit_logs` payload contract (`old_values` and `new_values`) for Hazardous Event lifecycle mutations (`Create`, `Update`, `Delete`) and standalone spatial-observation updates so child-table state (spatial observations, parent causality, attachments, and workflow status) is captured accurately without redundant unchanged fields.

## ADDED Requirements

### Requirement: Audit Snapshot Excludes Unused Legacy Collections

Hazardous Event audit snapshots written to `audit_logs` by `CreateHazardousEventUseCase`, `UpdateHazardousEventUseCase`, and `DeleteHazardousEventUseCase` SHALL omit `hazardDriverIds`, `fieldValues`, and `customFieldValues`, while preserving core event fields and `attachments`.

#### Scenario: Creating a hazardous event omits unused legacy arrays from new_values

- **WHEN** `CreateHazardousEventUseCase.execute` persists a new hazardous event
- **THEN** the `audit_logs` entry `new_values` contains core event fields and `attachments`
- **AND** `new_values` does NOT contain `hazardDriverIds`, `fieldValues`, or `customFieldValues`

#### Scenario: Deleting a hazardous event omits unused legacy arrays from old_values

- **WHEN** `DeleteHazardousEventUseCase.execute` deletes a hazardous event
- **THEN** the `audit_logs` entry `old_values` does NOT contain `hazardDriverIds`, `fieldValues`, or `customFieldValues`
- **AND** `new_values` is `null`

---

### Requirement: Create Audit Snapshot Captures Child-Table State Atomically

`CreateHazardousEventUseCase` SHALL record its `audit_logs` entry inside the same database transaction after workflow initialization, causal-edge persistence, and optional spatial-observation persistence complete. `new_values` SHALL include `workflowStatus`, `causeId`, `causalityExplanation`, and `spatialObservation` (`{ id, divisionIds, geometryCount } | null`).

#### Scenario: Creating an event with parent cause and spatial observation records complete child state

- **WHEN** `CreateHazardousEventUseCase.execute` creates an event with `causeId`, `causalityExplanation`, and `spatialObservation`
- **THEN** `audit_logs.new_values` includes `workflowStatus: "DRAFT"`, `causeId`, `causalityExplanation`, and `spatialObservation: { id, divisionIds, geometryCount }`
- **AND** `audit_logs.old_values` is `null`

#### Scenario: Transaction rollback prevents orphaned audit row

- **WHEN** causal-edge or spatial-observation persistence throws inside the create transaction
- **THEN** the transaction rolls back and `auditLogPort.record` is not committed

---

### Requirement: Update Audit Entry Records Changed-Key Diff Only

`UpdateHazardousEventUseCase` SHALL capture pre-update and post-update enriched snapshots (including `causeId`, `causalityExplanation`, `spatialObservation`, `attachments`, and `workflowStatus`) inside the same transaction after all child writes complete, and SHALL store only keys whose values changed in `old_values` and `new_values`.

#### Scenario: Updating description and magnitude stores only changed fields

- **WHEN** `UpdateHazardousEventUseCase.execute` updates only `description` and `magnitude` on an existing event
- **THEN** `audit_logs.old_values` and `audit_logs.new_values` contain only the keys that actually changed (e.g., `description`, `magnitude`, `updatedAt`, `updatedByUserId`)
- **AND** unchanged keys such as `startDate`, `endDate`, and `attachments` are omitted from both `old_values` and `new_values`

#### Scenario: Updating only spatial observation or parent cause records child-table diff

- **WHEN** `UpdateHazardousEventUseCase.execute` changes only `spatialObservation` or `causeId`
- **THEN** `audit_logs.old_values` contains the previous `spatialObservation` or `causeId`
- **AND** `audit_logs.new_values` contains the new `spatialObservation` (`{ id, divisionIds, geometryCount }`) or `causeId`

---

### Requirement: Delete Audit Snapshot Captures Pre-Delete Child State

`DeleteHazardousEventUseCase` SHALL include pre-delete `causeId`, `causalityExplanation`, and `spatialObservation` (`{ id, divisionIds, geometryCount } | null`) in `audit_logs.old_values` before deleting the event.

#### Scenario: Deleting an event with a spatial observation preserves its summary in old_values

- **WHEN** `DeleteHazardousEventUseCase.execute` deletes an event that has a recorded spatial observation
- **THEN** `audit_logs.old_values.spatialObservation` contains `{ id, divisionIds, geometryCount }`
- **AND** `audit_logs.new_values` is `null`

---

### Requirement: Standalone Spatial Observation Audit Captures Previous Observation in old_values

When `RecordSpatialObservationUseCase` writes an audit log entry (`auditAction` and `actingUserId` provided), it SHALL read the previous latest spatial observation before saving and store its summary (`{ id, divisionIds, geometryCount } | null`) in `old_values` and the saved summary in `new_values`.

#### Scenario: Recording a second spatial observation captures the prior observation in old_values

- **WHEN** `RecordSpatialObservationUseCase.execute` records a new observation for an event that already has a prior observation
- **THEN** `audit_logs.old_values` contains `{ id, divisionIds, geometryCount }` of the previous latest observation
- **AND** `audit_logs.new_values` contains `{ id, divisionIds, geometryCount }` of the newly saved observation

#### Scenario: Recording the first spatial observation sets old_values to null

- **WHEN** `RecordSpatialObservationUseCase.execute` records the first observation for an event
- **THEN** `audit_logs.old_values` is `null`
- **AND** `audit_logs.new_values` contains `{ id, divisionIds, geometryCount }`
