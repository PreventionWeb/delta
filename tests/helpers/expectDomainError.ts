import { expect } from "vitest";

/** Single-invocation assertion checking both exact Error subclass and exact message, returning the typed error for context checks. */
export function expectDomainError<T extends Error>(
	fn: () => unknown,
	ErrorClass: abstract new (...args: never[]) => T,
	message: string,
): T {
	let caught: unknown;
	try {
		fn();
	} catch (err) {
		caught = err;
	}
	expect(caught).toBeInstanceOf(ErrorClass);
	if (!(caught instanceof ErrorClass)) {
		throw new Error(`Expected ${ErrorClass.name}`);
	}
	expect(caught.message).toBe(message);
	return caught;
}
