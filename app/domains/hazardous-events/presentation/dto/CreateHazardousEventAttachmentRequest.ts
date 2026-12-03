import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export function isHttpOrHttpsUrl(value: string): boolean {
	try {
		const protocol = new URL(value).protocol.toLowerCase();
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

export const createLinkAttachmentRequestSchema = z.object({
	id: z.string().uuid().optional(),
	title: z.string().trim().min(1),
	url: z
		.string()
		.trim()
		.min(1)
		.refine(isHttpOrHttpsUrl, { message: "url must be a valid http(s) URL" }),
	tagIds: z.array(z.string().uuid()).optional(),
});

export class CreateLinkAttachmentRequest extends createZodDto(
	createLinkAttachmentRequestSchema,
) {}
