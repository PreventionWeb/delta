import type { HazardousEvent } from "../domain/HazardousEvent";
import type { Status } from "~/domains/validation-workflow/domain/WorkflowInstance";
import {
	mapHazardousEventFields,
	type HazardousEventDto,
} from "./dto/HazardousEventDto";

/** Compact spatial observation summary stored in audit_logs (avoids duplicating large GeoJSON arrays). */
export interface SpatialObservationAuditSummary {
	id: string;
	divisionIds: readonly string[];
	geometryCount: number;
}

export function toSpatialObservationAuditSummary(
	obs: {
		id: string;
		divisionIds: readonly string[];
		geometries: readonly unknown[];
	} | null,
): SpatialObservationAuditSummary | null {
	if (obs === null) {
		return null;
	}
	return {
		id: obs.id,
		divisionIds: [...obs.divisionIds],
		geometryCount: obs.geometries.length,
	};
}

/** Enriched, noise-free Hazardous Event snapshot for audit_logs.old_values / new_values. */
export type HazardousEventAuditSnapshot = Omit<
	HazardousEventDto,
	"workflowStatus" | "hazardDriverIds" | "fieldValues" | "customFieldValues"
> & {
	causeId: string | null;
	causalityExplanation: string | null;
	spatialObservation: SpatialObservationAuditSummary | null;
	workflowStatus: Status | null;
};

export interface HazardousEventAuditExtras {
	causeId: string | null;
	causalityExplanation: string | null;
	spatialObservation: SpatialObservationAuditSummary | null;
	workflowStatus: Status | null;
}

export function buildHazardousEventAuditSnapshot(
	event: HazardousEvent,
	extras: HazardousEventAuditExtras,
): HazardousEventAuditSnapshot {
	const {
		hazardDriverIds: _hazardDriverIds,
		fieldValues: _fieldValues,
		customFieldValues: _customFieldValues,
		...coreFields
	} = mapHazardousEventFields(event);

	return {
		...coreFields,
		causeId: extras.causeId,
		causalityExplanation: extras.causalityExplanation,
		spatialObservation: extras.spatialObservation,
		workflowStatus: extras.workflowStatus,
	};
}

/** Returns only the keys whose values changed between `before` and `after`. */
export function diffAuditSnapshots(
	before: HazardousEventAuditSnapshot,
	after: HazardousEventAuditSnapshot,
): {
	oldValues: Partial<HazardousEventAuditSnapshot>;
	newValues: Partial<HazardousEventAuditSnapshot>;
} {
	const oldValues: Record<string, unknown> = {};
	const newValues: Record<string, unknown> = {};

	const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<
		keyof HazardousEventAuditSnapshot
	>;

	for (const key of keys) {
		const prev = before[key];
		const next = after[key];
		if (JSON.stringify(prev) !== JSON.stringify(next)) {
			oldValues[key] = prev;
			newValues[key] = next;
		}
	}

	return {
		oldValues: oldValues as Partial<HazardousEventAuditSnapshot>,
		newValues: newValues as Partial<HazardousEventAuditSnapshot>,
	};
}
