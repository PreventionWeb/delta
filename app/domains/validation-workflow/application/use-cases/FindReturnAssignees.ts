import type {
	IValidatorCandidateRepository,
	ValidatorCandidate,
} from "../ports/IValidatorCandidateRepository";

export interface FindReturnAssigneesQuery {
	tenantId: string;
	excludingUserId: string;
}

/** The Return dialog's "Notify" list (legacy getReturnAssigneeUsers). No fallback: an empty
 * list shows legacy's "No users are available" hint instead. */
export class FindReturnAssigneesUseCase {
	constructor(
		private readonly validatorCandidateRepository: IValidatorCandidateRepository,
	) {}

	execute(
		query: FindReturnAssigneesQuery,
	): Promise<readonly ValidatorCandidate[]> {
		return this.validatorCandidateRepository.findReturnAssignees(
			query.tenantId,
			query.excludingUserId,
		);
	}
}
