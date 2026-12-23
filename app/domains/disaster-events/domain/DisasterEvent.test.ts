import { describe, expect, it } from "vitest";
import { ValidationError } from "~/shared/errors";
import { DisasterEvent, type DisasterEventProps } from "./DisasterEvent";

// A distinct value per scalar field, so a missing or swapped getter fails the "unchanged" test;
// fullProps() does the same for the parts.
function validProps(): DisasterEventProps {
	return {
		id: "event-1",
		tenantId: "tenant-1",
		hazardousEventId: "hazardous-event-1",
		disasterEventId: "parent-event-1",
		recordingOrganizationId: "organization-1",
		hipHazardId: "hip-hazard-1",
		hipClusterId: "hip-cluster-1",
		hipTypeId: "hip-type-1",
		nationalDisasterId: "national-1",
		otherId1: "other-1",
		otherId2: "other-2",
		otherId3: "other-3",
		nameNational: "Flood 2026",
		glide: "FL-2026-000001-IND",
		nameGlobalOrRegional: "Monsoon flood",
		startDate: "2026-05-01",
		endDate: "2026-05-20",
		startDateTime: "08:00:00",
		endDateTime: "18:00:00",
		startDateLocal: "1 May 2026",
		endDateLocal: "20 May 2026",
		durationDays: 20,
		hadOfficialWarningOrWeatherAdvisory: true,
		officialWarningAffectedAreas: "Coastal districts",
		dataSource: "National agency",
		nonEconomicLosses: "Heritage site",
		responseOperationsDescription: "Evacuation",
		humanitarianNeedsDescription: "Shelter",
		effectsTotalUsd: "1000",
		damagesSubtotalLocalCurrency: "1001",
		lossesSubtotalUSD: "1002",
		responseOperationsCostsLocalCurrency: "1003",
		responseCostTotalLocalCurrency: "1004",
		responseCostTotalUSD: "1005",
		humanitarianNeedsLocalCurrency: "1006",
		humanitarianNeedsUSD: "1007",
		rehabilitationCostsLocalCurrencyOverride: "1008",
		repairCostsLocalCurrencyOverride: "1009",
		replacementCostsLocalCurrencyOverride: "1010",
		recoveryNeedsLocalCurrencyOverride: "1011",
		apiImportId: "import-1",
		legacyData: { source: "legacy" },
		createdByUserId: "user-1",
		updatedByUserId: "user-2",
		createdAt: new Date("2026-05-21T10:00:00Z"),
		updatedAt: new Date("2026-05-22T10:00:00Z"),
		divisionIds: [],
		geometries: [],
		attachments: [],
		links: [],
	};
}

function fullProps(): DisasterEventProps {
	return {
		...validProps(),
		divisionIds: ["division-1", "division-2"],
		geometries: [
			{
				title: "Flooded area",
				geometry: { type: "Point", coordinates: [77, 28] },
			},
		],
		attachments: [
			{
				id: "attachment-1",
				fileKey: "uploads/report.pdf",
				fileName: "report.pdf",
				fileType: "application/pdf",
				fileSize: 2048,
			},
		],
		links: [
			{ id: "link-1", url: "https://example.org/report", title: "Report" },
		],
	};
}

const COLLECTIONS = [
	"divisionIds",
	"geometries",
	"attachments",
	"links",
] as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// Casts from here on build inputs the type forbids but an untyped caller could still pass.
function propsWith(overrides: Record<string, unknown>): DisasterEventProps {
	return { ...validProps(), ...overrides } as unknown as DisasterEventProps;
}

const factories = [
	["create", (props: DisasterEventProps) => DisasterEvent.create(props)],
	["rehydrate", (props: DisasterEventProps) => DisasterEvent.rehydrate(props)],
] as const;

describe.each(factories)("DisasterEvent.%s()", (_name, build) => {
	it("exposes every field it was given, unchanged", () => {
		const props = validProps();
		const event = build(props);
		const keys = Object.keys(props) as (keyof DisasterEventProps)[];

		expect(event).toBeInstanceOf(DisasterEvent);
		expect(keys).toHaveLength(50);
		for (const key of keys) {
			expect(event[key], key).toEqual(props[key]);
		}
	});

	it("exposes four empty collections when the event has no parts", () => {
		const event = build(validProps());

		expect(event.divisionIds).toEqual([]);
		expect(event.geometries).toEqual([]);
		expect(event.attachments).toEqual([]);
		expect(event.links).toEqual([]);
	});

	describe.each(["id", "tenantId"] as const)("required %s", (field) => {
		it.each(["", "   ", null, undefined, 42])(
			"throws ValidationError naming the field when it is %j",
			(value) => {
				const props = propsWith({ [field]: value });

				expect(() => build(props)).toThrow(
					new ValidationError(`${field} must not be empty`),
				);
				expect(() => build(props)).toThrow(ValidationError);
			},
		);
	});

	it.each([new Date("invalid"), null, "2026-05-21T10:00:00Z"])(
		"throws ValidationError when createdAt is %j",
		(createdAt) => {
			const props = propsWith({ createdAt });

			expect(() => build(props)).toThrow(
				new ValidationError("createdAt must be a valid Date"),
			);
			expect(() => build(props)).toThrow(ValidationError);
		},
	);

	it.each([new Date("invalid"), "2026-05-22T10:00:00Z", undefined])(
		"throws ValidationError when updatedAt is %j",
		(updatedAt) => {
			const props = propsWith({ updatedAt });

			expect(() => build(props)).toThrow(
				new ValidationError("updatedAt must be a valid Date"),
			);
			expect(() => build(props)).toThrow(ValidationError);
		},
	);

	it("accepts a never-updated event", () => {
		const event = build(propsWith({ updatedAt: null }));

		expect(event.updatedAt).toBeNull();
	});

	describe.each([
		"hazardousEventId",
		"disasterEventId",
		"recordingOrganizationId",
		"createdByUserId",
		"updatedByUserId",
	] as const)("uuid reference %s", (field) => {
		it.each([null, undefined, ""])("is null when given %j", (value) => {
			expect(build(propsWith({ [field]: value }))[field]).toBeNull();
		});
	});

	it.each([
		"hipHazardId",
		"hipClusterId",
		"hipTypeId",
		"apiImportId",
		"startDateLocal",
		"endDateLocal",
	] as const)("keeps %s as an empty string", (field) => {
		expect(build(propsWith({ [field]: "" }))[field]).toBe("");
	});

	it("drops the approval state and calculated costs of a stored row", () => {
		const row = {
			...validProps(),
			approvalStatus: "published",
			publishedByUserId: "user-9",
			repairCostsLocalCurrencyCalc: "500",
		};

		const serialised = JSON.stringify(build(row));

		// Proves the serialised form holds the entity's state, so the absences below mean something.
		expect(serialised).toContain("event-1");
		expect(serialised).toContain("1009");
		expect(serialised).not.toContain("approvalStatus");
		expect(serialised).not.toContain("published");
		expect(serialised).not.toContain("user-9");
		expect(serialised).not.toContain("repairCostsLocalCurrencyCalc");
		expect(serialised).not.toContain("500");
	});

	it("keeps its values when the caller changes the props object afterwards", () => {
		const props: Mutable<DisasterEventProps> = validProps();
		const event = build(props);

		props.nameNational = "Changed";
		props.createdAt.setTime(0);
		props.updatedAt?.setTime(0);

		expect(event.nameNational).toBe("Flood 2026");
		expect(event.createdAt).toEqual(new Date("2026-05-21T10:00:00Z"));
		expect(event.updatedAt).toEqual(new Date("2026-05-22T10:00:00Z"));
	});

	it("keeps its dates when the caller changes a returned date", () => {
		const event = build(validProps());

		event.createdAt.setTime(0);
		event.updatedAt?.setTime(0);

		expect(event.createdAt).toEqual(new Date("2026-05-21T10:00:00Z"));
		expect(event.updatedAt).toEqual(new Date("2026-05-22T10:00:00Z"));
	});

	describe("parts", () => {
		it("exposes every part it was given, in order", () => {
			const props = fullProps();
			const event = build(props);

			expect(event.divisionIds).toEqual(["division-1", "division-2"]);
			expect(event.geometries).toEqual(props.geometries);
			expect(event.attachments).toEqual(props.attachments);
			expect(event.links).toEqual(props.links);
		});

		describe.each(COLLECTIONS)("%s", (collection) => {
			it.each([null, undefined, "division-1"])(
				"throws ValidationError when it is %j",
				(value) => {
					const props = propsWith({ [collection]: value });

					expect(() => build(props)).toThrow(
						new ValidationError(`${collection} must be an array`),
					);
					expect(() => build(props)).toThrow(ValidationError);
				},
			);

			it("keeps its items when the caller pushes onto the props array afterwards", () => {
				const props = fullProps();
				const event = build(props);
				const expected = [...props[collection]];

				// Simulates a caller that ignores `readonly`.
				(props[collection] as unknown as unknown[]).push(props[collection][0]);

				expect(event[collection]).toEqual(expected);
			});

			it("keeps its items when the caller pushes onto a returned array", () => {
				const event = build(fullProps());
				const returned = event[collection] as unknown as unknown[];
				const length = returned.length;

				returned.push(returned[0]);

				expect(event[collection]).toHaveLength(length);
			});
		});

		describe.each(["geometries", "attachments", "links"] as const)(
			"%s element",
			(collection) => {
				it.each([null, undefined, 42])(
					"throws ValidationError naming the collection for %j",
					(element) => {
						const props = propsWith({ [collection]: [element] });

						expect(() => build(props)).toThrow(
							new ValidationError(
								`${collection} must not contain a null or non-object element`,
							),
						);
					},
				);
			},
		);

		it.each([
			[["division-1", ""]],
			[["division-1", "   "]],
			[["division-1", 42]],
			[[null]],
		])("throws ValidationError naming divisionIds for %j", (divisionIds) => {
			expect(() => build(propsWith({ divisionIds }))).toThrow(
				new ValidationError(
					"divisionIds must not contain an empty or non-string id",
				),
			);
		});

		it("throws ValidationError naming divisionIds for a duplicate id", () => {
			const props = propsWith({ divisionIds: ["division-1", "division-1"] });

			expect(() => build(props)).toThrow(
				new ValidationError("divisionIds must not contain duplicate ids"),
			);
			expect(() => build(props)).toThrow(ValidationError);
		});

		it("accepts distinct division ids in the given order", () => {
			const event = build(
				propsWith({ divisionIds: ["division-2", "division-1"] }),
			);

			expect(event.divisionIds).toEqual(["division-2", "division-1"]);
		});

		it.each([
			{ coordinates: [0, 0] },
			{ type: 5, coordinates: [0, 0] },
			null,
			"Point",
			undefined,
		])("throws ValidationError naming geometry for %j", (geometry) => {
			const props = propsWith({ geometries: [{ title: null, geometry }] });

			expect(() => build(props)).toThrow(
				new ValidationError(
					"geometries.geometry must be an object with a string type",
				),
			);
		});

		it.each([42, undefined])(
			"throws ValidationError naming title when a geometry title is %j",
			(title) => {
				const geometry = { ...fullProps().geometries[0], title };
				const props = propsWith({ geometries: [geometry] });

				expect(() => build(props)).toThrow(
					new ValidationError("geometries.title must be a string or null"),
				);
			},
		);

		describe.each(["id", "fileKey", "fileName", "fileType"] as const)(
			"attachment %s",
			(field) => {
				it.each([null, undefined, 42])(
					"throws ValidationError naming the field when it is %j",
					(value) => {
						const attachment = {
							...fullProps().attachments[0],
							[field]: value,
						};
						const props = propsWith({ attachments: [attachment] });

						expect(() => build(props)).toThrow(
							new ValidationError(`attachments.${field} must be a string`),
						);
					},
				);
			},
		);

		it.each(["10", Number.NaN, Number.POSITIVE_INFINITY, null])(
			"throws ValidationError naming fileSize when it is %s",
			(fileSize) => {
				const attachment = { ...fullProps().attachments[0], fileSize };
				const props = propsWith({ attachments: [attachment] });

				expect(() => build(props)).toThrow(
					new ValidationError("attachments.fileSize must be a finite number"),
				);
			},
		);

		describe.each(["id", "url"] as const)("link %s", (field) => {
			it.each([null, undefined, 42])(
				"throws ValidationError naming the field when it is %j",
				(value) => {
					const link = { ...fullProps().links[0], [field]: value };
					const props = propsWith({ links: [link] });

					expect(() => build(props)).toThrow(
						new ValidationError(`links.${field} must be a string`),
					);
				},
			);
		});

		it.each([42, undefined])(
			"throws ValidationError naming title when a link title is %j",
			(title) => {
				const link = { ...fullProps().links[0], title };
				const props = propsWith({ links: [link] });

				expect(() => build(props)).toThrow(
					new ValidationError("links.title must be a string or null"),
				);
			},
		);

		it("accepts an empty file name and an untitled link and geometry", () => {
			const attachment = { ...fullProps().attachments[0], fileName: "" };
			const link = { ...fullProps().links[0], title: null };
			const geometry = { ...fullProps().geometries[0], title: null };

			const event = build(
				propsWith({
					attachments: [attachment],
					links: [link],
					geometries: [geometry],
				}),
			);

			expect(event.attachments).toEqual([attachment]);
			expect(event.links).toEqual([link]);
			expect(event.geometries).toEqual([geometry]);
		});
	});
});

describe("DisasterEvent.create() date rule", () => {
	describe.each(["startDate", "endDate"] as const)("%s", (field) => {
		it.each([2026, null, undefined])(
			"throws ValidationError naming the field for the non-string %j",
			(value) => {
				expect(() =>
					DisasterEvent.create(propsWith({ [field]: value })),
				).toThrow(
					new ValidationError(`${field} must be YYYY, YYYY-MM or YYYY-MM-DD`),
				);
			},
		);
	});

	it("throws ValidationError naming startDate for an impossible day", () => {
		expect(() =>
			DisasterEvent.create(propsWith({ startDate: "2026-02-30" })),
		).toThrow(
			new ValidationError("startDate must be YYYY, YYYY-MM or YYYY-MM-DD"),
		);
	});

	it("throws ValidationError naming endDate for a malformed end", () => {
		expect(() =>
			DisasterEvent.create(propsWith({ endDate: "2026-13" })),
		).toThrow(
			new ValidationError("endDate must be YYYY, YYYY-MM or YYYY-MM-DD"),
		);
	});

	it("throws ValidationError when the end is before the start", () => {
		const props = propsWith({ startDate: "2027", endDate: "2026" });

		expect(() => DisasterEvent.create(props)).toThrow(
			new ValidationError("startDate must not be later than endDate"),
		);
		expect(() => DisasterEvent.create(props)).toThrow(ValidationError);
	});

	it.each([
		["2026-05", "2026"],
		["", ""],
		["", "2026"],
		["2026", ""],
	])("accepts %j to %j unchanged", (startDate, endDate) => {
		const event = DisasterEvent.create(propsWith({ startDate, endDate }));

		expect(event.startDate).toBe(startDate);
		expect(event.endDate).toBe(endDate);
	});
});

describe("DisasterEvent.rehydrate() date rule", () => {
	it("loads a stored non-padded start date unchanged", () => {
		const event = DisasterEvent.rehydrate(propsWith({ startDate: "2026-9-1" }));

		expect(event.startDate).toBe("2026-9-1");
	});

	it("loads a stored end before the start unchanged", () => {
		const event = DisasterEvent.rehydrate(
			propsWith({ startDate: "2024-06", endDate: "2024-01-15" }),
		);

		expect(event.startDate).toBe("2024-06");
		expect(event.endDate).toBe("2024-01-15");
	});

	it("does not refuse an update that leaves an out-of-order stored pair alone", () => {
		const stored = propsWith({ startDate: "2024-06", endDate: "2024-01-15" });
		// The load, then the rebuild an update makes: neither applies the date rule.
		DisasterEvent.rehydrate(stored);

		const updated = DisasterEvent.rehydrate({
			...stored,
			nameNational: "Renamed",
		});

		expect(updated.nameNational).toBe("Renamed");
		expect(updated.startDate).toBe("2024-06");
		expect(updated.endDate).toBe("2024-01-15");
	});
});

// Never called: `yarn tsc` fails if any of these lines starts to compile.
function _assertCompileTimeGuards(event: DisasterEvent): void {
	// @ts-expect-error -- the constructor is private.
	new DisasterEvent(validProps());
	// @ts-expect-error -- tenantId is read-only.
	event.tenantId = "changed";
	// @ts-expect-error -- divisionIds is read-only.
	event.divisionIds = [];
}
void _assertCompileTimeGuards;
