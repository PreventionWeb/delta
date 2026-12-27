-- Disable super-admin passwords that are still exactly as a published release seeded
-- them. An identical bcrypt string has the same salt and digest, so the password was
-- never changed; a rotated password always has a different string. Only SHA-256
-- fingerprints of the published strings are stored here. No operator input is needed.
CREATE SCHEMA IF NOT EXISTS delta_migrations;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS delta_migrations.applied (
    name text PRIMARY KEY
);
--> statement-breakpoint
DO $migration$
BEGIN
    LOCK TABLE delta_migrations.applied IN SHARE ROW EXCLUSIVE MODE;

    IF EXISTS (
        SELECT 1 FROM delta_migrations.applied WHERE name = 'disable_published_super_admin_seeds'
    ) THEN
        RETURN;
    END IF;

    UPDATE public.super_admin_users
    SET password = ''
    WHERE encode(sha256(convert_to(password, 'UTF8')), 'hex') IN (
        '3ae093227d258e89357246209e42fef1b68a1b7fa96c2e86d84f52d2dc809245', -- v0.2.1 to v0.2.3
        '3c962e8cbb7822c08c7d77aac6eebcab0ebead0284509735cd28a53cda42ec43', -- v0.3.1 to v0.3.3
        'b97af6c722215281a47eeb31171e5aeb35b66df9e2e1db06a3c16ac096f5f303'  -- v0.2.0 packaging snapshot
    );

    INSERT INTO delta_migrations.applied (name) VALUES ('disable_published_super_admin_seeds');
END
$migration$;
