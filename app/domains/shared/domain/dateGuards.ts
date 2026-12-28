/** Takes `unknown` so the `instanceof` check isn't removed as unreachable: a bad row can break the type. */
export function isInvalidDate(value: unknown): boolean {
	return !(value instanceof Date) || Number.isNaN(value.getTime());
}

/** Copies a Date so a caller can't change an entity by mutating the one it holds. */
export function cloneRequiredDate(date: Date): Date {
	return new Date(date.getTime());
}

/** `cloneRequiredDate` for a nullable field. */
export function cloneDate(date: Date | null): Date | null {
	return date === null ? null : cloneRequiredDate(date);
}
