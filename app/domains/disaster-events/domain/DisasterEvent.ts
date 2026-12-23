import { ValidationError } from "~/shared/errors";
import {
	assertDisasterEventDateFormat,
	assertDisasterEventDateOrder,
} from "./DisasterEventDates";

export type GeoJsonGeometry = {
	readonly type: string;
	readonly [key: string]: unknown;
};

export interface DisasterEventGeometryProps {
	readonly title: string | null;
	readonly geometry: GeoJsonGeometry;
}

export interface DisasterEventAttachmentProps {
	readonly id: string;
	readonly fileKey: string;
	readonly fileName: string;
	readonly fileType: string;
	readonly fileSize: number;
}

export interface DisasterEventLinkProps {
	readonly id: string;
	readonly url: string;
	readonly title: string | null;
}

/** Excludes the approval state and `*_calc` totals. */
export interface DisasterEventProps {
	readonly id: string;
	readonly tenantId: string;
	readonly hazardousEventId: string | null;
	/** The legacy parent event. */
	readonly disasterEventId: string | null;
	readonly recordingOrganizationId: string | null;
	readonly hipHazardId: string | null;
	readonly hipClusterId: string | null;
	readonly hipTypeId: string | null;
	readonly nationalDisasterId: string;
	readonly otherId1: string;
	readonly otherId2: string;
	readonly otherId3: string;
	readonly nameNational: string;
	readonly glide: string;
	readonly nameGlobalOrRegional: string;
	// Older rows may hold dates the date rule refuses.
	readonly startDate: string;
	readonly endDate: string;
	readonly startDateTime: string | null;
	readonly endDateTime: string | null;
	readonly startDateLocal: string | null;
	readonly endDateLocal: string | null;
	readonly durationDays: number | null;
	readonly hadOfficialWarningOrWeatherAdvisory: boolean;
	readonly officialWarningAffectedAreas: string;
	readonly dataSource: string;
	readonly nonEconomicLosses: string;
	readonly responseOperationsDescription: string;
	readonly humanitarianNeedsDescription: string;
	// Money columns are numeric, read as strings.
	readonly effectsTotalUsd: string | null;
	readonly damagesSubtotalLocalCurrency: string | null;
	readonly lossesSubtotalUSD: string | null;
	readonly responseOperationsCostsLocalCurrency: string | null;
	readonly responseCostTotalLocalCurrency: string | null;
	readonly responseCostTotalUSD: string | null;
	readonly humanitarianNeedsLocalCurrency: string | null;
	readonly humanitarianNeedsUSD: string | null;
	readonly rehabilitationCostsLocalCurrencyOverride: string | null;
	readonly repairCostsLocalCurrencyOverride: string | null;
	readonly replacementCostsLocalCurrencyOverride: string | null;
	readonly recoveryNeedsLocalCurrencyOverride: string | null;
	readonly apiImportId: string | null;
	readonly legacyData: unknown;
	readonly createdByUserId: string | null;
	readonly updatedByUserId: string | null;
	readonly createdAt: Date;
	readonly updatedAt: Date | null;
	readonly divisionIds: readonly string[];
	readonly geometries: readonly DisasterEventGeometryProps[];
	readonly attachments: readonly DisasterEventAttachmentProps[];
	readonly links: readonly DisasterEventLinkProps[];
}

function assertNonEmptyString(value: unknown, fieldName: string): void {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new ValidationError(`${fieldName} must not be empty`);
	}
}

function isInvalidDate(value: unknown): boolean {
	return !(value instanceof Date) || Number.isNaN(value.getTime());
}

function cloneDate(date: Date | null): Date | null {
	return date === null ? null : new Date(date.getTime());
}

// Uuid columns only: text references such as the HIP ids keep "".
function emptyToNull(value: string | null | undefined): string | null {
	return value == null || value === "" ? null : value;
}

// Fails as a ValidationError, not a TypeError.
function assertIsArray(
	value: unknown,
	collection: string,
): asserts value is readonly unknown[] {
	if (!Array.isArray(value)) {
		throw new ValidationError(`${collection} must be an array`);
	}
}

function assertArrayOfObjects(value: unknown, collection: string): void {
	assertIsArray(value, collection);
	for (const item of value) {
		if (typeof item !== "object" || item === null) {
			throw new ValidationError(
				`${collection} must not contain a null or non-object element`,
			);
		}
	}
}

function assertDivisionIds(divisionIds: readonly string[]): void {
	assertIsArray(divisionIds, "divisionIds");
	for (const divisionId of divisionIds) {
		if (typeof divisionId !== "string" || divisionId.trim().length === 0) {
			throw new ValidationError(
				"divisionIds must not contain an empty or non-string id",
			);
		}
	}
	// Mirrors the table's unique constraint, so stored rows always pass.
	if (new Set(divisionIds).size !== divisionIds.length) {
		throw new ValidationError("divisionIds must not contain duplicate ids");
	}
}

function assertGeometries(
	geometries: readonly DisasterEventGeometryProps[],
): void {
	assertArrayOfObjects(geometries, "geometries");
	for (const { title, geometry } of geometries) {
		if (title !== null && typeof title !== "string") {
			throw new ValidationError("geometries.title must be a string or null");
		}
		if (geometry == null || typeof geometry.type !== "string") {
			throw new ValidationError(
				"geometries.geometry must be an object with a string type",
			);
		}
	}
}

// Type checks only: each entry point keeps its own non-empty rules.
function assertAttachments(
	attachments: readonly DisasterEventAttachmentProps[],
): void {
	assertArrayOfObjects(attachments, "attachments");
	for (const attachment of attachments) {
		for (const field of ["id", "fileKey", "fileName", "fileType"] as const) {
			if (typeof attachment[field] !== "string") {
				throw new ValidationError(`attachments.${field} must be a string`);
			}
		}
		if (!Number.isFinite(attachment.fileSize)) {
			throw new ValidationError("attachments.fileSize must be a finite number");
		}
	}
}

function assertLinks(links: readonly DisasterEventLinkProps[]): void {
	assertArrayOfObjects(links, "links");
	for (const link of links) {
		for (const field of ["id", "url"] as const) {
			if (typeof link[field] !== "string") {
				throw new ValidationError(`links.${field} must be a string`);
			}
		}
		if (link.title !== null && typeof link.title !== "string") {
			throw new ValidationError("links.title must be a string or null");
		}
	}
}

// Copied by name, so a stored row's extra columns never reach the entity.
function toCheckedProps(props: DisasterEventProps): DisasterEventProps {
	assertNonEmptyString(props.id, "id");
	assertNonEmptyString(props.tenantId, "tenantId");
	if (isInvalidDate(props.createdAt)) {
		throw new ValidationError("createdAt must be a valid Date");
	}
	if (props.updatedAt !== null && isInvalidDate(props.updatedAt)) {
		throw new ValidationError("updatedAt must be a valid Date");
	}
	assertDivisionIds(props.divisionIds);
	assertGeometries(props.geometries);
	assertAttachments(props.attachments);
	assertLinks(props.links);

	return {
		id: props.id,
		tenantId: props.tenantId,
		hazardousEventId: emptyToNull(props.hazardousEventId),
		disasterEventId: emptyToNull(props.disasterEventId),
		recordingOrganizationId: emptyToNull(props.recordingOrganizationId),
		hipHazardId: props.hipHazardId,
		hipClusterId: props.hipClusterId,
		hipTypeId: props.hipTypeId,
		nationalDisasterId: props.nationalDisasterId,
		otherId1: props.otherId1,
		otherId2: props.otherId2,
		otherId3: props.otherId3,
		nameNational: props.nameNational,
		glide: props.glide,
		nameGlobalOrRegional: props.nameGlobalOrRegional,
		startDate: props.startDate,
		endDate: props.endDate,
		startDateTime: props.startDateTime,
		endDateTime: props.endDateTime,
		startDateLocal: props.startDateLocal,
		endDateLocal: props.endDateLocal,
		durationDays: props.durationDays,
		hadOfficialWarningOrWeatherAdvisory:
			props.hadOfficialWarningOrWeatherAdvisory,
		officialWarningAffectedAreas: props.officialWarningAffectedAreas,
		dataSource: props.dataSource,
		nonEconomicLosses: props.nonEconomicLosses,
		responseOperationsDescription: props.responseOperationsDescription,
		humanitarianNeedsDescription: props.humanitarianNeedsDescription,
		effectsTotalUsd: props.effectsTotalUsd,
		damagesSubtotalLocalCurrency: props.damagesSubtotalLocalCurrency,
		lossesSubtotalUSD: props.lossesSubtotalUSD,
		responseOperationsCostsLocalCurrency:
			props.responseOperationsCostsLocalCurrency,
		responseCostTotalLocalCurrency: props.responseCostTotalLocalCurrency,
		responseCostTotalUSD: props.responseCostTotalUSD,
		humanitarianNeedsLocalCurrency: props.humanitarianNeedsLocalCurrency,
		humanitarianNeedsUSD: props.humanitarianNeedsUSD,
		rehabilitationCostsLocalCurrencyOverride:
			props.rehabilitationCostsLocalCurrencyOverride,
		repairCostsLocalCurrencyOverride: props.repairCostsLocalCurrencyOverride,
		replacementCostsLocalCurrencyOverride:
			props.replacementCostsLocalCurrencyOverride,
		recoveryNeedsLocalCurrencyOverride:
			props.recoveryNeedsLocalCurrencyOverride,
		apiImportId: props.apiImportId,
		legacyData: props.legacyData,
		createdByUserId: emptyToNull(props.createdByUserId),
		updatedByUserId: emptyToNull(props.updatedByUserId),
		createdAt: new Date(props.createdAt.getTime()),
		updatedAt: cloneDate(props.updatedAt),
		divisionIds: [...props.divisionIds],
		geometries: [...props.geometries],
		attachments: [...props.attachments],
		links: [...props.links],
	};
}

export class DisasterEvent {
	private readonly props: DisasterEventProps;

	private constructor(props: DisasterEventProps) {
		this.props = props;
	}

	/** @throws {ValidationError} for a structure fault or a date that breaks the date rule. */
	static create(props: DisasterEventProps): DisasterEvent {
		const checked = toCheckedProps(props);
		assertDisasterEventDateFormat(checked.startDate, "startDate");
		assertDisasterEventDateFormat(checked.endDate, "endDate");
		assertDisasterEventDateOrder(checked.startDate, checked.endDate);
		return new DisasterEvent(checked);
	}

	/**
	 * Structure only, so every stored row loads; updates rebuild here, not via `create()`.
	 *
	 * @throws {ValidationError} for a structure fault.
	 */
	static rehydrate(props: DisasterEventProps): DisasterEvent {
		return new DisasterEvent(toCheckedProps(props));
	}

	get id(): string {
		return this.props.id;
	}

	get tenantId(): string {
		return this.props.tenantId;
	}

	get hazardousEventId(): string | null {
		return this.props.hazardousEventId;
	}

	get disasterEventId(): string | null {
		return this.props.disasterEventId;
	}

	get recordingOrganizationId(): string | null {
		return this.props.recordingOrganizationId;
	}

	get hipHazardId(): string | null {
		return this.props.hipHazardId;
	}

	get hipClusterId(): string | null {
		return this.props.hipClusterId;
	}

	get hipTypeId(): string | null {
		return this.props.hipTypeId;
	}

	get nationalDisasterId(): string {
		return this.props.nationalDisasterId;
	}

	get otherId1(): string {
		return this.props.otherId1;
	}

	get otherId2(): string {
		return this.props.otherId2;
	}

	get otherId3(): string {
		return this.props.otherId3;
	}

	get nameNational(): string {
		return this.props.nameNational;
	}

	get glide(): string {
		return this.props.glide;
	}

	get nameGlobalOrRegional(): string {
		return this.props.nameGlobalOrRegional;
	}

	get startDate(): string {
		return this.props.startDate;
	}

	get endDate(): string {
		return this.props.endDate;
	}

	get startDateTime(): string | null {
		return this.props.startDateTime;
	}

	get endDateTime(): string | null {
		return this.props.endDateTime;
	}

	get startDateLocal(): string | null {
		return this.props.startDateLocal;
	}

	get endDateLocal(): string | null {
		return this.props.endDateLocal;
	}

	get durationDays(): number | null {
		return this.props.durationDays;
	}

	get hadOfficialWarningOrWeatherAdvisory(): boolean {
		return this.props.hadOfficialWarningOrWeatherAdvisory;
	}

	get officialWarningAffectedAreas(): string {
		return this.props.officialWarningAffectedAreas;
	}

	get dataSource(): string {
		return this.props.dataSource;
	}

	get nonEconomicLosses(): string {
		return this.props.nonEconomicLosses;
	}

	get responseOperationsDescription(): string {
		return this.props.responseOperationsDescription;
	}

	get humanitarianNeedsDescription(): string {
		return this.props.humanitarianNeedsDescription;
	}

	get effectsTotalUsd(): string | null {
		return this.props.effectsTotalUsd;
	}

	get damagesSubtotalLocalCurrency(): string | null {
		return this.props.damagesSubtotalLocalCurrency;
	}

	get lossesSubtotalUSD(): string | null {
		return this.props.lossesSubtotalUSD;
	}

	get responseOperationsCostsLocalCurrency(): string | null {
		return this.props.responseOperationsCostsLocalCurrency;
	}

	get responseCostTotalLocalCurrency(): string | null {
		return this.props.responseCostTotalLocalCurrency;
	}

	get responseCostTotalUSD(): string | null {
		return this.props.responseCostTotalUSD;
	}

	get humanitarianNeedsLocalCurrency(): string | null {
		return this.props.humanitarianNeedsLocalCurrency;
	}

	get humanitarianNeedsUSD(): string | null {
		return this.props.humanitarianNeedsUSD;
	}

	get rehabilitationCostsLocalCurrencyOverride(): string | null {
		return this.props.rehabilitationCostsLocalCurrencyOverride;
	}

	get repairCostsLocalCurrencyOverride(): string | null {
		return this.props.repairCostsLocalCurrencyOverride;
	}

	get replacementCostsLocalCurrencyOverride(): string | null {
		return this.props.replacementCostsLocalCurrencyOverride;
	}

	get recoveryNeedsLocalCurrencyOverride(): string | null {
		return this.props.recoveryNeedsLocalCurrencyOverride;
	}

	get apiImportId(): string | null {
		return this.props.apiImportId;
	}

	get legacyData(): unknown {
		return this.props.legacyData;
	}

	get createdByUserId(): string | null {
		return this.props.createdByUserId;
	}

	get updatedByUserId(): string | null {
		return this.props.updatedByUserId;
	}

	get createdAt(): Date {
		return new Date(this.props.createdAt.getTime());
	}

	get updatedAt(): Date | null {
		return cloneDate(this.props.updatedAt);
	}

	get divisionIds(): readonly string[] {
		return [...this.props.divisionIds];
	}

	get geometries(): readonly DisasterEventGeometryProps[] {
		return [...this.props.geometries];
	}

	get attachments(): readonly DisasterEventAttachmentProps[] {
		return [...this.props.attachments];
	}

	get links(): readonly DisasterEventLinkProps[] {
		return [...this.props.links];
	}
}
