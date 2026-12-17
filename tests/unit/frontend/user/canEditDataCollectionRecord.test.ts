import { describe, it, expect } from "vitest";
import {
	canEditDataCollectionRecord,
	type RoleId,
} from "~/frontend/user/roles";

// Characterization pin: exact results today for every role x approval status.
type StatusKey =
	| "draft"
	| "waiting-for-validation"
	| "needs-revision"
	| "validated"
	| "published"
	| "undefined";

type Row = Record<StatusKey, boolean>;

const LOCKED_FOR_ALL: Pick<
	Row,
	"waiting-for-validation" | "validated" | "published"
> = {
	"waiting-for-validation": false,
	validated: false,
	published: false,
};

// Keyed by RoleId so a new role breaks the type-check until it is pinned.
const EXPECTED_BY_ROLE: Record<RoleId, Row> = {
	"data-viewer": {
		draft: false,
		"needs-revision": false,
		undefined: false,
		...LOCKED_FOR_ALL,
	},
	"data-collector": {
		draft: true,
		"needs-revision": true,
		undefined: true,
		...LOCKED_FOR_ALL,
	},
	"data-validator": {
		draft: true,
		"needs-revision": true,
		undefined: true,
		...LOCKED_FOR_ALL,
	},
	admin: {
		draft: true,
		"needs-revision": true,
		undefined: true,
		...LOCKED_FOR_ALL,
	},
	super_admin: {
		draft: true,
		"needs-revision": true,
		undefined: true,
		...LOCKED_FOR_ALL,
	},
};

const EXPECTED_NULL_ROLE: Row = {
	draft: false,
	"waiting-for-validation": false,
	"needs-revision": false,
	validated: false,
	published: false,
	undefined: false,
};

const STATUS_KEYS: StatusKey[] = [
	"draft",
	"waiting-for-validation",
	"needs-revision",
	"validated",
	"published",
	"undefined",
];

function toStatusArg(key: StatusKey): string | undefined {
	return key === "undefined" ? undefined : key;
}

type Case = { role: RoleId | null; status: StatusKey; expected: boolean };

const CASES: Case[] = [
	...(Object.keys(EXPECTED_BY_ROLE) as RoleId[]).flatMap((role) =>
		STATUS_KEYS.map((status) => ({
			role,
			status,
			expected: EXPECTED_BY_ROLE[role][status],
		})),
	),
	...STATUS_KEYS.map((status) => ({
		role: null,
		status,
		expected: EXPECTED_NULL_ROLE[status],
	})),
];

describe("canEditDataCollectionRecord", () => {
	it("covers every role plus null across every approval status plus undefined", () => {
		expect(CASES).toHaveLength(36);
	});

	it.each(CASES)(
		"returns $expected for role $role on a record with approval status $status",
		({ role, status, expected }) => {
			expect(canEditDataCollectionRecord(role, toStatusArg(status))).toBe(
				expected,
			);
		},
	);

	it.each(["PUBLISHED", "Validated", "Waiting-For-Validation"])(
		"returns false for admin when the locked status is written in mixed case (%s)",
		(status) => {
			expect(canEditDataCollectionRecord("admin", status)).toBe(false);
		},
	);

	it("returns true for admin on an unknown approval status string", () => {
		expect(canEditDataCollectionRecord("admin", "archived")).toBe(true);
	});

	it("returns true for an unknown role string on a draft record", () => {
		expect(canEditDataCollectionRecord("unknown-role", "draft")).toBe(true);
	});

	it("returns false for an empty-string role", () => {
		expect(canEditDataCollectionRecord("", "draft")).toBe(false);
	});
});
