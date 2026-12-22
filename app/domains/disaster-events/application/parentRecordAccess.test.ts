import { describe, expect, it } from "vitest";
import type { Tx } from "~/db.server";
import type { approvalStatusIds } from "~/frontend/approval";
import {
	canEditDataCollectionRecord,
	roleHasPermission,
	roles,
} from "~/frontend/user/roles";
import { AuthorizationError, NotFoundError } from "~/shared/errors";
import { DisasterRecord } from "../domain/DisasterRecord";
import {
	EDIT_LOCKED,
	loadReadableParentRecord,
	loadWritableParentRecord,
} from "./parentRecordAccess";
import type { IApprovalStateReader } from "./ports/IApprovalStateReader";
import type { IDisasterRecordRepository } from "./ports/IDisasterRecordRepository";

const TENANT_A = "tenant-A";
const TENANT_B = "tenant-B";
const RECORD_ID = "record-1";
const TX = { name: "caller-tx" } as unknown as Tx;

type ReadCall = [id: string, tenantId: string, tx: Tx | undefined];

function createFakes(initialStatus = "draft", ownerTenantId = TENANT_A) {
	const record = DisasterRecord.rehydrate({
		id: RECORD_ID,
		tenantId: ownerTenantId,
		disasterEventId: null,
	});
	const notFound = new NotFoundError("DisasterRecord", RECORD_ID);
	const findByIdCalls: ReadCall[] = [];
	const statusCalls: ReadCall[] = [];
	const store = { status: initialStatus, deleted: false };

	function assertReadable(id: string, tenantId: string): void {
		if (store.deleted || id !== RECORD_ID || tenantId !== ownerTenantId) {
			throw notFound;
		}
	}

	const repository: Pick<IDisasterRecordRepository, "findById"> = {
		async findById(id, tenantId, tx) {
			findByIdCalls.push([id, tenantId, tx]);
			assertReadable(id, tenantId);
			return record;
		},
	};
	const reader: IApprovalStateReader = {
		async getRecordApprovalStatus(recordId, tenantId, tx) {
			statusCalls.push([recordId, tenantId, tx]);
			assertReadable(recordId, tenantId);
			return store.status;
		},
	};

	return {
		record,
		notFound,
		findByIdCalls,
		statusCalls,
		store,
		repository,
		reader,
		readable: (id = RECORD_ID, tenantId = TENANT_A, tx?: Tx) =>
			loadReadableParentRecord(repository, id, tenantId, tx),
		writable: (id = RECORD_ID, tenantId = TENANT_A, tx?: Tx) =>
			loadWritableParentRecord(repository, reader, id, tenantId, tx),
	};
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => expect.fail("expected the call to reject"),
		(error: unknown) => error,
	);
}

/** Resolves once `parties` callers have arrived, so their calls really overlap. */
function createBarrier(parties: number): () => Promise<void> {
	let arrived = 0;
	let open: () => void;
	const opened = new Promise<void>((resolve) => {
		open = resolve;
	});
	return () => {
		arrived += 1;
		if (arrived === parties) open();
		return opened;
	};
}

describe.each(["readable", "writable"] as const)(
	"tenant check of the %s function",
	(kind) => {
		it("returns the record of the caller's tenant", async () => {
			const fakes = createFakes();

			await expect(fakes[kind]()).resolves.toBe(fakes.record);
			expect(fakes.findByIdCalls).toEqual([[RECORD_ID, TENANT_A, undefined]]);
		});

		it("passes on the port's NotFoundError for a missing record", async () => {
			const fakes = createFakes();

			await expect(fakes[kind]("no-such-record")).rejects.toBe(fakes.notFound);
			expect(fakes.statusCalls).toEqual([]);
		});

		it.each(["draft", "published"])(
			"passes on the port's NotFoundError for another tenant's %s record, without reading its status",
			async (status) => {
				const fakes = createFakes(status, TENANT_B);

				await expect(fakes[kind]()).rejects.toBe(fakes.notFound);
				expect(fakes.findByIdCalls).toEqual([[RECORD_ID, TENANT_A, undefined]]);
				expect(fakes.statusCalls).toEqual([]);
			},
		);
	},
);

describe("loadReadableParentRecord", () => {
	// It is given no status reader, so it cannot read the status.
	it("returns a published record", async () => {
		const fakes = createFakes("published");

		await expect(fakes.readable()).resolves.toBe(fakes.record);
	});

	it("passes the caller's transaction to its read", async () => {
		const fakes = createFakes();

		await fakes.readable(RECORD_ID, TENANT_A, TX);

		expect(fakes.findByIdCalls).toEqual([[RECORD_ID, TENANT_A, TX]]);
		expect(fakes.findByIdCalls[0][2]).toBe(TX);
	});
});

describe("loadWritableParentRecord", () => {
	it.each([
		["waiting-for-validation", "SUBMITTED"],
		["validated", "APPROVED"],
		["published", "PUBLISHED"],
		["PUBLISHED", "PUBLISHED"],
		["Waiting-For-Validation", "SUBMITTED"],
	])(
		"refuses a record stored as %j, without naming the tenant",
		async (stored, workflowStatus) => {
			const error = await rejectionOf(createFakes(stored).writable());

			expect(error).toBeInstanceOf(AuthorizationError);
			const refusal = error as AuthorizationError;
			expect(refusal.message).toBe(
				"Record cannot be edited in its current workflow status",
			);
			expect(refusal.context).toStrictEqual({
				reason: "EDIT_LOCKED",
				disasterRecordId: RECORD_ID,
				workflowStatus,
			});
			expect(refusal.message + JSON.stringify(refusal.context)).not.toContain(
				TENANT_A,
			);
		},
	);

	it.each([
		"draft",
		"needs-revision",
		"Draft",
		"",
		"archived",
		"rejected",
		" published",
	])("returns a record stored as %j", async (stored) => {
		const fakes = createFakes(stored);

		await expect(fakes.writable()).resolves.toBe(fakes.record);
	});

	it("pins the reason value callers match on", () => {
		expect(EDIT_LOCKED).toBe("EDIT_LOCKED");
	});

	it("rejects with NotFoundError when the record is deleted between the two reads", async () => {
		const fakes = createFakes();
		const repository: Pick<IDisasterRecordRepository, "findById"> = {
			async findById(id, tenantId, tx) {
				const found = await fakes.repository.findById(id, tenantId, tx);
				fakes.store.deleted = true;
				return found;
			},
		};

		await expect(
			loadWritableParentRecord(repository, fakes.reader, RECORD_ID, TENANT_A),
		).rejects.toBe(fakes.notFound);
		expect(fakes.statusCalls).toHaveLength(1);
	});

	it.each([
		["the caller's transaction", TX],
		["no transaction (undefined)", undefined],
	])("passes %s to both reads", async (_label, tx) => {
		const fakes = createFakes();

		await fakes.writable(RECORD_ID, TENANT_A, tx);

		expect(fakes.findByIdCalls).toHaveLength(1);
		expect(fakes.findByIdCalls[0][2]).toBe(tx);
		expect(fakes.statusCalls).toEqual([[RECORD_ID, TENANT_A, tx]]);
		expect(fakes.statusCalls[0][2]).toBe(tx);
	});

	it("refuses on a status that only the caller's transaction can see", async () => {
		const fakes = createFakes("draft");
		const reader: IApprovalStateReader = {
			async getRecordApprovalStatus(_recordId, _tenantId, tx) {
				return tx === TX ? "waiting-for-validation" : "draft";
			},
		};

		await expect(
			loadWritableParentRecord(
				fakes.repository,
				reader,
				RECORD_ID,
				TENANT_A,
				TX,
			),
		).rejects.toBeInstanceOf(AuthorizationError);
	});

	it("allows a write whose status was read before a submission, and refuses the next one", async () => {
		const fakes = createFakes("draft");
		const submitted = createBarrier(2);
		const statusRead = createBarrier(2);
		const reader: IApprovalStateReader = {
			async getRecordApprovalStatus(recordId, tenantId, tx) {
				const status = await fakes.reader.getRecordApprovalStatus(
					recordId,
					tenantId,
					tx,
				);
				await statusRead();
				await submitted();
				return status;
			},
		};

		const write = loadWritableParentRecord(
			fakes.repository,
			reader,
			RECORD_ID,
			TENANT_A,
		);
		await statusRead();
		fakes.store.status = "waiting-for-validation";
		await submitted();

		await expect(write).resolves.toBe(fakes.record);
		await expect(fakes.writable()).rejects.toBeInstanceOf(AuthorizationError);
	});

	it.each([
		["published", ["refused", "refused"]],
		["draft", ["allowed", "allowed"]],
	])(
		"gives two overlapping calls on a %s record the same answer",
		async (status, expected) => {
			const fakes = createFakes(status);
			const bothReading = createBarrier(2);
			const reader: IApprovalStateReader = {
				async getRecordApprovalStatus(recordId, tenantId, tx) {
					await bothReading();
					return fakes.reader.getRecordApprovalStatus(recordId, tenantId, tx);
				},
			};
			const outcome = () =>
				loadWritableParentRecord(
					fakes.repository,
					reader,
					RECORD_ID,
					TENANT_A,
				).then(
					() => "allowed",
					(error: unknown) =>
						error instanceof AuthorizationError ? "refused" : "failed",
				);

			await expect(Promise.all([outcome(), outcome()])).resolves.toEqual(
				expected,
			);
		},
	);
});

describe("overlapping calls that read different statuses", () => {
	it("decides each call on the status that call read", async () => {
		const bothRead = createBarrier(2);
		const outcome = (status: string) => {
			const fakes = createFakes(status);
			const reader: IApprovalStateReader = {
				async getRecordApprovalStatus(recordId, tenantId, tx) {
					const stored = await fakes.reader.getRecordApprovalStatus(
						recordId,
						tenantId,
						tx,
					);
					await bothRead();
					return stored;
				},
			};
			return loadWritableParentRecord(
				fakes.repository,
				reader,
				RECORD_ID,
				TENANT_A,
			).then(
				() => "allowed",
				(error: unknown) =>
					error instanceof AuthorizationError ? "refused" : "failed",
			);
		};

		await expect(
			Promise.all([outcome("published"), outcome("draft")]),
		).resolves.toEqual(["refused", "allowed"]);
	});
});

describe("role x status parity with canEditDataCollectionRecord", () => {
	// Keyed by the legacy type, so a new legacy status fails tsc until its lock state is decided.
	const LEGACY_EDITABLE: Record<approvalStatusIds, boolean> = {
		draft: true,
		"waiting-for-validation": false,
		"needs-revision": true,
		validated: false,
		published: false,
	};
	const EDITABLE_BY_STATUS: Record<string, boolean> = {
		...LEGACY_EDITABLE,
		PUBLISHED: false,
		VALIDATED: false,
		"Waiting-For-Validation": false,
		Draft: true,
		"": true,
		archived: true,
		" published": true,
	};
	const EDIT_DATA_ROLES = ["data-collector", "data-validator", "admin"];

	function pairs(roleList: readonly (string | null)[]) {
		return roleList.flatMap((role) =>
			Object.entries(EDITABLE_BY_STATUS).map(([status, editable]) => ({
				role,
				status,
				editable,
			})),
		);
	}

	async function resultsFor(role: string | null, status: string) {
		// Runs for every pair, before the role gate, so no pair is skipped.
		const writable = await createFakes(status)
			.writable()
			.then(
				() => true,
				(error: unknown) => {
					if (error instanceof AuthorizationError) return false;
					throw error;
				},
			);
		const mayEditData = roleHasPermission(role, "EditData");
		return {
			today: mayEditData && canEditDataCollectionRecord(role, status),
			now: mayEditData && writable,
		};
	}

	it.each(pairs([...Object.keys(roles), "unknown-role", "", null]))(
		"gives role $role the same result as the legacy check for status $status",
		async ({ role, status }) => {
			const { today, now } = await resultsFor(role, status);

			expect(now).toBe(today);
		},
	);

	it.each(pairs(EDIT_DATA_ROLES))(
		"gives role $role the result $editable for status $status",
		async ({ role, status, editable }) => {
			await expect(resultsFor(role, status)).resolves.toEqual({
				today: editable,
				now: editable,
			});
		},
	);

	it.each(pairs(["data-viewer", "super_admin", "unknown-role", "", null]))(
		"refuses role $role for status $status",
		async ({ role, status }) => {
			await expect(resultsFor(role, status)).resolves.toEqual({
				today: false,
				now: false,
			});
		},
	);

	it("covers every defined role", () => {
		expect(Object.keys(roles).sort()).toEqual(
			[...EDIT_DATA_ROLES, "data-viewer", "super_admin"].sort(),
		);
	});
});
