import type { IHazardousEventRepository } from "../ports/IHazardousEventRepository";
import type { IHazardousEventAttachmentRepository } from "../ports/IHazardousEventAttachmentRepository";
import type { IHazardousEventAttachmentStorageService } from "../ports/IHazardousEventAttachmentStorageService";
import type { GetWorkflowInstanceByEntityUseCase } from "~/domains/validation-workflow/application/use-cases/GetWorkflowInstanceByEntity";
import type { IAuditLogPort } from "~/domains/shared/audit-log/application/ports/IAuditLogPort";
import { HAZARDOUS_EVENT_AUDIT_TABLE_NAME } from "../dto/HazardousEventDto";
import { assertNonEmptyString } from "../assertNonEmptyString";
import { isStatusAwareEditBlocked } from "../editPolicy";
import { AuthorizationError, NotFoundError } from "~/shared/errors";

export interface DeleteHazardousEventAttachmentCommand {
	tenantId: string;
	hazardousEventId: string;
	attachmentId: string;
	actingUserId?: string;
	actingUserRole?: string | null;
	auditAction?: string;
}

export class DeleteHazardousEventAttachmentUseCase {
	constructor(
		private readonly hazardousEventRepository: Pick<
			IHazardousEventRepository,
			"findById"
		>,
		private readonly attachmentRepository: Pick<
			IHazardousEventAttachmentRepository,
			"delete"
		>,
		private readonly storageService?: Pick<
			IHazardousEventAttachmentStorageService,
			"deleteAttachmentFile"
		>,
		private readonly getWorkflowInstanceByEntityUseCase?: Pick<
			GetWorkflowInstanceByEntityUseCase,
			"execute"
		>,
		private readonly auditLogPort?: Pick<IAuditLogPort, "record">,
	) {}

	async execute(command: DeleteHazardousEventAttachmentCommand): Promise<void> {
		assertNonEmptyString(command.tenantId, "tenantId");
		assertNonEmptyString(command.hazardousEventId, "hazardousEventId");
		assertNonEmptyString(command.attachmentId, "attachmentId");

		// Verifies the parent event exists and belongs to the caller's tenant; throws NotFoundError if not.
		await this.hazardousEventRepository.findById(
			command.hazardousEventId,
			command.tenantId,
		);

		if (
			command.actingUserRole !== undefined &&
			this.getWorkflowInstanceByEntityUseCase
		) {
			const workflow = await this.getWorkflowInstanceByEntityUseCase.execute({
				entityId: command.hazardousEventId,
				entityType: "HE",
			});
			if (
				isStatusAwareEditBlocked(
					command.actingUserRole,
					workflow?.status ?? null,
				)
			) {
				throw new AuthorizationError(
					"Record cannot be edited in its current workflow status",
				);
			}
		}

		const deleted = await this.attachmentRepository.delete(
			command.hazardousEventId,
			command.attachmentId,
		);

		if (!deleted) {
			throw new NotFoundError("HazardousEventAttachment", command.attachmentId);
		}

		if (this.storageService && deleted.fileKey) {
			await this.storageService.deleteAttachmentFile(
				deleted.fileKey,
				command.tenantId,
				command.hazardousEventId,
			);
		}

		if (command.auditAction && command.actingUserId && this.auditLogPort) {
			await this.auditLogPort.record({
				tableName: HAZARDOUS_EVENT_AUDIT_TABLE_NAME,
				recordId: command.hazardousEventId,
				userId: command.actingUserId,
				action: command.auditAction,
				oldValues: deleted,
				newValues: null,
				countryAccountsId: command.tenantId,
			});
		}
	}
}
