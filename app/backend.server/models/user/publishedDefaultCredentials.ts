// Published super-admin seed credentials that must never authenticate.
// Neither value reveals a password. Keep both in step with the migrations
// 20261209120000_disable_legacy_super_admin_password.sql (verifier) and
// 20261216030000_disable_published_super_admin_seeds.sql (fingerprints).

/** bcrypt hash used only to recognise the former default password at sign-in. */
export const FORMER_DEFAULT_PASSWORD_VERIFIER =
	"$2a$10$zkA0Re9m8sMW2WVI3YrbqObZjOO3reB1i8N7ORZkTcQkBGvp8G93y";

/** SHA-256 of each bcrypt string that a release seeded for a super admin. */
export const PUBLISHED_SEED_HASH_FINGERPRINTS: ReadonlySet<string> = new Set([
	"3ae093227d258e89357246209e42fef1b68a1b7fa96c2e86d84f52d2dc809245",
	"3c962e8cbb7822c08c7d77aac6eebcab0ebead0284509735cd28a53cda42ec43",
	"b97af6c722215281a47eeb31171e5aeb35b66df9e2e1db06a3c16ac096f5f303",
]);
