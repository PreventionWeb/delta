import { describe, expect, it } from "vitest";
import type {
	IValidatorCandidateRepository,
	ValidatorCandidate,
	ValidatorCandidateRole,
} from "../ports/IValidatorCandidateRepository";
import { FindReturnAssigneesUseCase } from "./FindReturnAssignees";

class FakeValidatorCandidateRepository implements IValidatorCandidateRepository {
	readonly findReturnAssigneesCalls: [string, string][] = [];
	readonly findByRoleCalls: ValidatorCandidateRole[] = [];

	constructor(private readonly assignees: readonly ValidatorCandidate[]) {}

	async findByRole(
		_tenantId: string,
		role: ValidatorCandidateRole,
	): Promise<readonly ValidatorCandidate[]> {
		this.findByRoleCalls.push(role);
		return [];
	}

	async findReturnAssignees(
		tenantId: string,
		excludingUserId: string,
	): Promise<readonly ValidatorCandidate[]> {
		this.findReturnAssigneesCalls.push([tenantId, excludingUserId]);
		return this.assignees;
	}
}

const ann: ValidatorCandidate = {
	id: "ann",
	firstName: "Ann",
	lastName: "Collector",
	email: "ann@example.com",
};
const bob: ValidatorCandidate = {
	id: "bob",
	firstName: "Bob",
	lastName: "Validator",
	email: "bob@example.com",
};

describe("FindReturnAssigneesUseCase", () => {
	it("passes the repository's assignees through unchanged, in order", async () => {
		const repository = new FakeValidatorCandidateRepository([ann, bob]);
		const useCase = new FindReturnAssigneesUseCase(repository);

		const result = await useCase.execute({
			tenantId: "tenant-A",
			excludingUserId: "u1",
		});

		expect(result).toEqual([ann, bob]);
		expect(repository.findReturnAssigneesCalls).toEqual([["tenant-A", "u1"]]);
	});

	it("returns an empty list as empty, with no fallback query", async () => {
		const repository = new FakeValidatorCandidateRepository([]);
		const useCase = new FindReturnAssigneesUseCase(repository);

		await expect(
			useCase.execute({ tenantId: "tenant-A", excludingUserId: "u1" }),
		).resolves.toEqual([]);
		expect(repository.findByRoleCalls).toEqual([]);
	});
});
