/** Keeps password-hashing library and hash-format details (including dummy hashes) out of application code. */
export interface IPasswordHasher {
	/** Resolves to `false` when either input is empty or mismatched, without throwing. */
	compare(plaintext: string, passwordHash: string): Promise<boolean>;

	/**
	 * Runs comparable-cost dummy verification matching the active hash cost factor when no account
	 * matches, mitigating email-enumeration timing side channels (callers or implementations must
	 * keep empty-password paths timing-uniform). Resolves to `void` so callers cannot branch on a
	 * dummy boolean.
	 */
	compareAgainstDummy(plaintext: string): Promise<void>;
}
