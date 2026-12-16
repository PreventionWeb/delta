----
-- Source: 20261209120000_disable_legacy_super_admin_password.sql
----

CREATE SCHEMA IF NOT EXISTS delta_migrations;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS delta_migrations.applied (
    name text PRIMARY KEY
);
--> statement-breakpoint
DO $migration$
DECLARE
    legacy_password text := current_setting('delta.legacy_super_admin_password', true);
    -- Verify the input independently of whether any account still uses the former default.
    legacy_password_verifier CONSTANT text := '$2a$10$zkA0Re9m8sMW2WVI3YrbqObZjOO3reB1i8N7ORZkTcQkBGvp8G93y';
BEGIN
    LOCK TABLE delta_migrations.applied IN SHARE ROW EXCLUSIVE MODE;

    IF EXISTS (
        SELECT 1 FROM delta_migrations.applied WHERE name = 'disable_legacy_super_admin_password'
    ) THEN
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM public.super_admin_users WHERE password <> '') THEN
        -- Without the former default, independently salted copies of it cannot be
        -- recognised. Do not block the upgrade and do not record completion: untouched
        -- seeds are disabled by 20261216030000_disable_published_super_admin_seeds.sql,
        -- and the application refuses the former default at sign-in.
        IF COALESCE(legacy_password, '') = '' THEN
            RAISE NOTICE 'Optional super-admin password sweep skipped: no former default supplied.';
            RETURN;
        END IF;

        IF public.crypt(legacy_password, legacy_password_verifier) IS DISTINCT FROM legacy_password_verifier THEN
            RAISE EXCEPTION 'Incorrect former default super-admin password; verify the value and retry the upgrade.';
        END IF;

        UPDATE public.super_admin_users
        SET password = ''
        WHERE CASE
            WHEN password ~ '^\$2[aby]\$(0[4-9]|[12][0-9]|3[01])\$[./A-Za-z0-9]{53}$' THEN
                public.crypt(legacy_password, '$2a$' || substr(password, 5)) = '$2a$' || substr(password, 5)
            ELSE false
        END;
    END IF;

    INSERT INTO delta_migrations.applied (name) VALUES ('disable_legacy_super_admin_password');
END
$migration$;



----
-- Source: 20261215074524_update_version_no_to_0_3_4.sql
----

UPDATE dts_system_info
SET version_no = '0.3.4',
updated_at = NOW();