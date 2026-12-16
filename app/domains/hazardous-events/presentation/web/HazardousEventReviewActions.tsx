import { useEffect, useRef, useState } from "react";
import { useFetcher, useHref, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import type { Status } from "~/domains/validation-workflow/domain/WorkflowInstance";
import { Dialog } from "~/design-system/components/Dialog";
import { LegacyButton as Button } from "~/design-system/components/LegacyButton";
import { Checkbox } from "~/design-system/components/Checkbox";
import { Link } from "~/design-system/components/Link";
import { MultiSelectCombobox } from "~/design-system/components/MultiSelectCombobox";
import {
	ToastRegion,
	createToastQueue,
} from "~/design-system/components/Toast";
import { workflowStatusDisplay } from "./workflowStatusDisplay";
import type {
	DetailWorkflowAction,
	DetailWorkflowActionResult,
} from "./formDataMappers";

// Values from legacy View.tsx.
const ERROR_TOAST_TIMEOUT_MS = 8000;
const COMMENT_MAX_LENGTH = 500;
const COMMENT_WARNING_LENGTH = 450;
const GENERIC_ERROR_KEY = "workflow_actions.errors.generic";
const STATUS_CHANGED_KEY = "workflow_actions.errors.status_changed";

// Legacy's 50rem dialog (w-200); Dialog has no width prop, so the body sets it. No scale class
// expresses "viewport minus the panel chrome", so the mobile cap stays arbitrary.
const DIALOG_BODY_CLASS = "w-200 max-w-[calc(100vw-5rem)]";
// Not legacy's #999 (fails WCAG AA); the save-submit modal's accessible grey.
const MUTED_TEXT_CLASS = "text-gray-500";
// Legacy's inline justify-content:left; `!` beats style-dts.css's unlayered space-between.
const OPTION_ITEM_CLASS = "dts-attachments__item justify-start!";
// Without shrink-0 the inline suggestion list shrinks to one clipped row inside the dialog's flex
// column. The outline makes the keyboard-focused option visible; the shared #f5f5f5 is ~1.1:1.
const NOTIFY_CLASS = [
	"[&_.dts-select-popover]:shrink-0",
	"[&_.dts-select-popover_[data-focus-visible]]:outline-2",
	"[&_.dts-select-popover_[data-focus-visible]]:-outline-offset-2",
	"[&_.dts-select-popover_[data-focus-visible]]:outline-dts-input-border-hover",
].join(" ");

export interface ReturnAssignee {
	id: string;
	name: string;
}

export interface HazardousEventReviewActionsProps {
	canReview: boolean;
	workflowStatus: Status | null;
	returnAssignees: readonly ReturnAssignee[];
}

type OpenDialog = "validate-or-return" | "return" | null;

function CommentField({
	id,
	value,
	onChange,
	disabled = false,
}: {
	id: string;
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
}) {
	const { t } = useTranslation("hazardous-events");
	const placeholder = t("workflow_actions.comment_placeholder");
	return (
		<>
			<textarea
				id={id}
				name={id}
				className="dts-text-input min-h-28 disabled:opacity-60"
				required
				disabled={disabled}
				value={value}
				maxLength={COMMENT_MAX_LENGTH}
				placeholder={placeholder}
				aria-label={placeholder}
				onChange={(e) => onChange(e.target.value)}
			/>
			{/* No space before the unit: legacy parity (design.md O1). */}
			{/* Legacy's red fails WCAG AA. */}
			<div
				className={`text-right ${
					value.length > COMMENT_WARNING_LENGTH ? "text-red-600" : "text-black"
				}`}
			>
				{value.length}/{COMMENT_MAX_LENGTH}
				{t("workflow_actions.characters")}
			</div>
		</>
	);
}

function OptionRadio({
	id,
	label,
	checked,
	onChange,
}: {
	id: string;
	label: string;
	checked: boolean;
	onChange?: () => void;
}) {
	return (
		<div className="dts-form-component">
			<label>
				<div className="dts-form-component__field--horizontal">
					<input
						id={id}
						type="radio"
						name="reviewAction"
						aria-label={label}
						checked={checked}
						onChange={onChange}
						readOnly={onChange === undefined}
					/>
				</div>
			</label>
		</div>
	);
}

/** Legacy View.tsx's reviewer buttons, dialogs, confirmation and error toast on the detail page. */
export function HazardousEventReviewActions({
	canReview,
	workflowStatus,
	returnAssignees,
}: HazardousEventReviewActionsProps) {
	const { t, i18n } = useTranslation("hazardous-events");
	const fetcher = useFetcher<DetailWorkflowActionResult>();
	const revalidator = useRevalidator();
	const listHref = useHref("..", { relative: "path" });
	const [toastQueue] = useState(createToastQueue);
	const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
	const [confirmedAction, setConfirmedAction] =
		useState<DetailWorkflowAction | null>(null);
	const [choice, setChoice] = useState<"validate" | "reject">("validate");
	const [publishChecked, setPublishChecked] = useState(false);
	const [comment, setComment] = useState("");
	const [assigneeIds, setAssigneeIds] = useState<readonly string[]>([]);
	// Catches a second activation that lands before the disabled button renders.
	const submitPending = useRef(false);
	const submitting = fetcher.state !== "idle";
	const commentBlank = comment.trim() === "";

	// Legacy drops picked users that a refreshed list no longer offers.
	useEffect(() => {
		const offered = new Set(returnAssignees.map((assignee) => assignee.id));
		setAssigneeIds((ids) =>
			ids.every((id) => offered.has(id))
				? ids
				: ids.filter((id) => offered.has(id)),
		);
	}, [returnAssignees]);

	useEffect(() => {
		if (fetcher.state !== "idle") {
			return;
		}
		submitPending.current = false;
		if (fetcher.data === undefined) {
			return;
		}
		if (fetcher.data.ok) {
			setOpenDialog(null);
			setConfirmedAction(fetcher.data.action);
			setChoice("validate");
			setPublishChecked(false);
			setComment("");
			setAssigneeIds([]);
			return;
		}
		const { messageKey } = fetcher.data;
		// Another reviewer acted first: the open dialog no longer matches the record.
		if (messageKey === STATUS_CHANGED_KEY) {
			setOpenDialog(null);
		}
		const detail = t(
			i18n.exists(messageKey, { ns: "hazardous-events" })
				? messageKey
				: GENERIC_ERROR_KEY,
		);
		toastQueue.add(
			{
				variant: "error",
				// Legacy's summary line, then the detail.
				message: `${t("workflow_actions.error_toast_summary")}\n${detail}`,
			},
			{ timeout: ERROR_TOAST_TIMEOUT_MS },
		);
		// A 4xx skips React Router's revalidation; legacy's 200 refreshed the page.
		revalidator.revalidate();
		// Only a new response toasts or confirms, not a re-render or language change.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [fetcher.state, fetcher.data]);

	function submit(action: DetailWorkflowAction) {
		if (submitPending.current) {
			return;
		}
		submitPending.current = true;
		const formData = new FormData();
		formData.append("action", action);
		formData.append("rejection-comments", comment.trim());
		if (action === "submit-return") {
			formData.append("assignedToUserIds", assigneeIds.join(","));
		}
		fetcher.submit(formData, { method: "post" });
	}

	const validateOrReturnAction: DetailWorkflowAction =
		choice === "reject"
			? "submit-reject"
			: publishChecked
				? "submit-publish"
				: "submit-validate";
	const submitLabels: Record<DetailWorkflowAction, string> = {
		"submit-validate": t("workflow_actions.validate_record"),
		"submit-publish": t("workflow_actions.validate_and_publish_record"),
		"submit-reject": t("workflow_actions.return_record"),
		"submit-return": t("workflow_actions.return_record"),
	};
	const isReturnConfirmation =
		confirmedAction === "submit-reject" || confirmedAction === "submit-return";
	const status = workflowStatusDisplay(workflowStatus);

	return (
		<>
			<ToastRegion
				queue={toastQueue}
				closeLabel={t("workflow_actions.close")}
			/>
			{canReview && workflowStatus === "SUBMITTED" && (
				<Button
					variant="system-primary"
					className="m-1.5"
					onPress={() => setOpenDialog("validate-or-return")}
				>
					{t("workflow_actions.validate_or_return")}
				</Button>
			)}
			{canReview &&
				(workflowStatus === "APPROVED" || workflowStatus === "PUBLISHED") && (
					<Button
						variant="system-primary"
						className="m-1.5"
						onPress={() => setOpenDialog("return")}
					>
						{t("workflow_actions.return")}
					</Button>
				)}

			<Dialog
				isOpen={openDialog === "validate-or-return"}
				onOpenChange={(open) =>
					setOpenDialog(open ? "validate-or-return" : null)
				}
				title={t("workflow_actions.validate_or_return")}
				closeLabel={t("workflow_actions.close")}
				outsideClickDismissDisabled
			>
				<div className={DIALOG_BODY_CLASS}>
					<p>{t("workflow_actions.instructions")}</p>
					<ul className="dts-attachments">
						<li className={OPTION_ITEM_CLASS}>
							<OptionRadio
								id="review-action-validate"
								label={t("workflow_actions.validate")}
								checked={choice === "validate"}
								onChange={() => setChoice("validate")}
							/>
							<div className="flex flex-col gap-1 text-left">
								<span>{t("workflow_actions.validate")}</span>
								<span className={MUTED_TEXT_CLASS}>
									{t("workflow_actions.validate_description")}
								</span>
								<div className="mt-2.5">
									<Checkbox
										name="publish-checkbox"
										checked={publishChecked}
										onChange={(checked) => {
											setPublishChecked(checked);
											if (checked) setChoice("validate");
										}}
										label={
											<span className="flex flex-col">
												<span>{t("workflow_actions.publish")}</span>
												<span className={MUTED_TEXT_CLASS}>
													{t("workflow_actions.publish_description")}
												</span>
											</span>
										}
									/>
								</div>
							</div>
						</li>
						<li className={OPTION_ITEM_CLASS}>
							<OptionRadio
								id="review-action-reject"
								label={t("workflow_actions.return_with_comments")}
								checked={choice === "reject"}
								onChange={() => {
									setPublishChecked(false);
									setChoice("reject");
								}}
							/>
							<div className="flex w-full flex-col gap-2.5 text-left">
								<span>{t("workflow_actions.return_with_comments")}</span>
								<span className={MUTED_TEXT_CLASS}>
									{t("workflow_actions.return_with_comments_description")}
								</span>
								<CommentField
									id="reject-comments-textarea-submit"
									value={comment}
									onChange={setComment}
									disabled={choice !== "reject"}
								/>
							</div>
						</li>
						<li>
							<Button
								variant="system-primary"
								className="w-full"
								disabled={submitting || (choice === "reject" && commentBlank)}
								onPress={() => submit(validateOrReturnAction)}
							>
								{submitLabels[validateOrReturnAction]}
							</Button>
						</li>
					</ul>
				</div>
			</Dialog>

			<Dialog
				isOpen={openDialog === "return"}
				onOpenChange={(open) => setOpenDialog(open ? "return" : null)}
				title={t("workflow_actions.return")}
				closeLabel={t("workflow_actions.close")}
				outsideClickDismissDisabled
			>
				<div className={DIALOG_BODY_CLASS}>
					<ul className="dts-attachments">
						<li className={OPTION_ITEM_CLASS}>
							<OptionRadio
								id="review-action-return"
								label={t("workflow_actions.return_with_comments")}
								checked
							/>
							<div className="flex w-9/10 flex-col gap-2.5 text-left">
								<span>{t("workflow_actions.return_with_comments")}</span>
								<span className={MUTED_TEXT_CLASS}>
									{t("workflow_actions.return_description_to_user")}
								</span>
								<CommentField
									id="reject-comments-textarea-return"
									value={comment}
									onChange={setComment}
								/>
								<div className={NOTIFY_CLASS}>
									<MultiSelectCombobox
										name="assignedToUserIds"
										label={t("workflow_actions.notify")}
										options={returnAssignees}
										selectedIds={assigneeIds}
										onSelectionChange={setAssigneeIds}
										disabled={returnAssignees.length === 0}
										removeLabel={(name) =>
											t("workflow_actions.remove_user", { name })
										}
									/>
								</div>
								{returnAssignees.length === 0 && (
									<small className={MUTED_TEXT_CLASS}>
										{t("workflow_actions.no_users_available")}
									</small>
								)}
							</div>
						</li>
						<li>
							<Button
								variant="system-primary"
								className="w-full"
								disabled={
									submitting || commentBlank || assigneeIds.length === 0
								}
								onPress={() => submit("submit-return")}
							>
								{submitLabels["submit-return"]}
							</Button>
						</li>
					</ul>
				</div>
			</Dialog>

			<Dialog
				isOpen={confirmedAction !== null}
				onOpenChange={(open) => {
					if (!open) setConfirmedAction(null);
				}}
				title={t(
					isReturnConfirmation
						? "workflow_actions.confirmation.returned_title"
						: "workflow_actions.confirmation.validated_title",
				)}
				closeLabel={t("workflow_actions.close")}
				outsideClickDismissDisabled
			>
				<div className={DIALOG_BODY_CLASS}>
					<p>
						{t(
							isReturnConfirmation
								? "workflow_actions.confirmation.returned_text"
								: "workflow_actions.confirmation.validated_text",
						)}
					</p>
					<p>
						<strong>{t("workflow_actions.confirmation.status")}:</strong>{" "}
						<span className={status.className} style={status.style} />{" "}
						{t(`status.${status.labelKey}`)}
					</p>
					<div className="flex flex-col gap-2.5">
						<Button
							variant="system-primary"
							className="w-full"
							onPress={() => setConfirmedAction(null)}
						>
							{t("workflow_actions.confirmation.view_this_event")}
						</Button>
						<Link
							href={listHref}
							className="mg-button mg-button-outline w-full"
						>
							{t("workflow_actions.confirmation.view_all_events")}
						</Link>
					</div>
				</div>
			</Dialog>
		</>
	);
}
