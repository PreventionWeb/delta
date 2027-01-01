---
name: test-binary-release
description: >-
  Run an isolated Docker verification of the standalone release bundle in
  ./dts_shared_binary for both Fresh Installation and Database Upgrade (from an
  existing PostgreSQL SQL backup), verify initial and final app versions,
  HTTP/auth flows, and transactional rollback, then remove all test containers
  and temporary images. Use when asked to test a new binary build, verify fresh
  installation, or test upgrading a database backup against ./dts_shared_binary.
---

# Test Binary Release (`./dts_shared_binary`)

Verify a standalone release bundle in `./dts_shared_binary` **as-is** in isolated Docker containers across two scenarios: **Fresh Installation** and **Upgrade from Backup**, then tear down all test resources and produce a structured test report.

---

## 1. Inputs & Path Resolution

1. **Binary bundle (sole app Docker build context)**: `./dts_shared_binary`
   - Do **not** copy `yarn.lock`, `app/`, `scripts/`, or other files from the parent repository into the test app image.
   - Read `./dts_shared_binary/package.json` to determine the expected target `version` (e.g., `0.3.4`).
2. **Upgrade backup SQL (`BACKUP_SQL_PATH`)** — resolve in this order:
   1. Explicit `BACKUP_SQL_PATH` provided by the user.
   2. `./tmp/db-backup/upgrade-source.sql` (git-ignored and Docker-ignored).
   - If neither exists, check if `./tmp/db-backup/` contains a single `*.sql` file; otherwise ask the user for the backup path.
   - _Tip for operators_: Keep large backup archives outside the repo and symlink into `./tmp/db-backup/upgrade-source.sql` (`ln -s /path/to/backup.sql tmp/db-backup/upgrade-source.sql`) to avoid duplicating files across clones.
3. **Docker runtime**:
   - On Linux/macOS, use `docker` directly.
   - On Windows with WSL Docker (or if Docker Desktop is stopped), run Docker commands through WSL (`wsl --cd /tmp -e bash -lc '...'`), mapping Windows workspace paths to their WSL/Linux paths (check `Get-PSDrive` or `wslpath` if needed).
4. **Former default super-admin password (for Upgrade Check C)**:
   - Never commit, store on disk, or ask to write this value into files. Ask the user at execution time if needed, and pass it ephemerally via `-e PGOPTIONS="-c delta.legacy_super_admin_password=<FORMER_DEFAULT_PASSWORD>"` only during the positive upgrade run.

> [!CAUTION]
> **Security & Repo Hygiene**
>
> - **As-is testing**: Do not modify any files in `./dts_shared_binary` or the repository while testing unless the user explicitly asks you to fix defects afterward.
> - **No leaked secrets**: Never write `<FORMER_DEFAULT_PASSWORD>`, test passwords, or raw bcrypt hashes into repository files, Dockerfiles, `.env` files on disk, or test reports.
> - **Full cleanup**: Always remove all test containers (`-v`), networks, temporary images, and `/tmp` helper files when finished.

---

## 2. Pre-Flight & Build Temporary App Image

1. Verify Docker daemon connectivity (`docker info`) and check `postgis/postgis:17-3.5`:
   ```bash
   docker run --rm postgis/postgis:17-3.5 psql --version
   ```
   - _PG 17.6+ dump note_: If the backup dump was created with `pg_dump >= 17.6` (contains `\restrict` / `\unrestrict` lines) while `postgis/postgis:17-3.5` ships `psql 17.5`, stream-strip only `^\\(un)?restrict ` during restore (`sed -E '/^\\(un)?restrict /d'`) without altering the source dump file on disk.
2. Write `/tmp/Dockerfile.delta-binary-test` outside the repo:
   ```dockerfile
   FROM node:24-bookworm-slim
   WORKDIR /delta
   RUN apt-get update \
       && apt-get install -y --no-install-recommends postgresql-client curl \
       && rm -rf /var/lib/apt/lists/*
   COPY . /delta/
   RUN chmod +x /delta/*.sh
   EXPOSE 3000
   ```
3. Build strictly from `./dts_shared_binary`:
   ```bash
   docker build -t delta-binary-test:local -f /tmp/Dockerfile.delta-binary-test ./dts_shared_binary
   ```
   Verify `/delta` inside the image contains the bundle files (including `yarn.lock` if bundled) and no `node_modules` yet.

---

## 3. Phase 1 — Fresh Installation Test

1. **Start isolated containers**:
   - Create `delta-fresh-net`.
   - Start `delta-fresh-db` (`postgis/postgis:17-3.5`, `POSTGRES_USER=delta_test`, `POSTGRES_PASSWORD=delta_test_pass`, `POSTGRES_DB=postgres`).
   - Wait for TCP readiness (`docker exec -e PGPASSWORD=delta_test_pass delta-fresh-db pg_isready -h 127.0.0.1 -U delta_test -d postgres`) so `psql` does not hit the temporary `initdb` Unix-socket server before PostgreSQL restarts.
   - Start `delta-fresh-app` (`delta-binary-test:local`, `sleep infinity`).
2. **Initialize database (`init_db.sh`)**:
   - Run `sh /delta/init_db.sh` inside `delta-fresh-app` (use `script -qec` PTY + `PAGER=cat PSQL_PAGER=cat` if `init_db.sh` uses `psql -W`), feeding host `delta-fresh-db`, port `5432`, db `dts_fresh`, user `delta_test`, and password.
   - Verify exit code `0`, zero SQL `ERROR`/`FATAL` lines, `public` table count, `postgis` + `pgcrypto` extensions, `dts_system_info.version_no` matches `package.json`, `delta_migrations.applied` contains `disable_legacy_super_admin_password`, and `public.super_admin_users` has `0` rows.
3. **Install production dependencies (`init_website.sh`)**:
   - Run `bash /delta/init_website.sh` inside `delta-fresh-app` and verify exit code `0`, `yarn`, `/delta/node_modules`, and `dotenv` on `PATH`. Note whether `yarn.lock` was used (`--frozen-lockfile`) or regenerated.
4. **Configure `.env` inside the container only & start app (`start.sh`)**:
   - Write `/delta/.env` inside `delta-fresh-app` (`DATABASE_URL` pointing to `delta-fresh-db:5432/dts_fresh`, `NODE_ENV=production`, `PORT=3000`, `PUBLIC_URL=http://localhost:3000`, `SESSION_SECRET`, `EMAIL_TRANSPORT=file`, `EMAIL_FROM`, `AUTHENTICATION_SUPPORTED=form`).
   - Start `bash /delta/start.sh` and verify the unified DELTA server (`:3000`, serving React Router SSR, `/healthz`, `/readyz`, and the NestJS API under `/api`) starts cleanly.
5. **Verify HTTP & super-admin login**:
   - Confirm HTTP `200` on `/`, `/en/admin/login` (no `"System configuration errors"` banner, `csrfToken` present), `/en/user/login`, and `/assets/themes/lara-light-blue/theme.css`.
   - Provision a temporary super-admin account via `bcryptjs` + SQL `INSERT`, then `POST /en/admin/login` with CSRF token + cookie jar → confirm `302` to `/en/admin/country-accounts` → `GET /en/admin/country-accounts` returns `200`.
6. **Cleanup Phase 1**:
   - `docker rm -f -v delta-fresh-app delta-fresh-db && docker network rm delta-fresh-net`

---

## 4. Phase 2 — Upgrade Test (From Backup SQL)

1. **Start DB container & restore backup**:
   - Create `delta-upgrade-net`.
   - Start `delta-upgrade-db` (`postgis/postgis:17-3.5`, `POSTGRES_DB=dts_training`), mounting the directory containing `BACKUP_SQL_PATH` read-only (`:ro`) at `/backup`.
   - Wait for TCP readiness (`pg_isready -h 127.0.0.1`).
   - Restore the backup with `-v ON_ERROR_STOP=1` (stream-stripping `\restrict` / `\unrestrict` if `psql` is 17.5 and the dump is >= 17.6). Verify exit code `0`.
2. **Record Pre-Upgrade Baseline**:
   - Query `dts_system_info.version_no` (**Initial DB Version**), `to_regclass('delta_migrations.applied')`, `super_admin_users` (`email`, `password <> ''`), and row counts for `country_accounts`, `"user"`, `disaster_event`, `disaster_records`, `hazardous_event`, and `super_admin_users`.
3. **Start fresh app container & run `init_website.sh`**:
   - Start `delta-upgrade-app` (`delta-binary-test:local`, `sleep infinity`) on `delta-upgrade-net`.
   - Run `bash /delta/init_website.sh` and verify exit code `0`.
4. **Test `upgrade_database.sh` (Fail-Closed, Rollback, Positive, Idempotency)**:
   - _If `super_admin_users` contains non-empty password hashes and `delta_migrations.applied` does not yet record `disable_legacy_super_admin_password`_:
     - **Check A (no `PGOPTIONS`)**: On a separate restore, run `upgrade_database.sh`; verify exit `0`, that `delta_migrations.applied` contains `disable_published_super_admin_seeds` but not `disable_legacy_super_admin_password`, that untouched published seeds have `password = ''`, and that all other passwords are unchanged. Restore the backup again before Check B.
     - **Check B (wrong `PGOPTIONS`)**: Run `upgrade_database.sh` with a bogus password; verify exit `1` (`Incorrect former default super-admin password`) and full rollback.
     - **Check C (valid `<FORMER_DEFAULT_PASSWORD>` via ephemeral `PGOPTIONS`)**: Verify exit `0`.
   - _Otherwise_: Run `upgrade_database.sh` once and verify exit `0`.
   - **Post-Upgrade DB Checks**:
     - Record **Final DB Version** (`dts_system_info.version_no` — must match `package.json` `"version"`).
     - Verify `delta_migrations.applied` contains `disable_published_super_admin_seeds`, and also `disable_legacy_super_admin_password` after Check C.
     - Verify `super_admin_users` remediation (any account using the former default has `password = ''`, custom passwords remain `has_password = t`).
     - Confirm all baseline row counts match identically.
   - **Check D (Idempotency)**: Re-run `upgrade_database.sh` without `PGOPTIONS`; verify exit `0` and unchanged `version_no`.
5. **Start upgraded app & verify HTTP + auth**:
   - Configure `/delta/.env` inside `delta-upgrade-app` pointing to `delta-upgrade-db:5432/dts_training`.
   - Start `bash /delta/start.sh`; verify HTTP `200` on `/`, `/en/admin/login` (no config errors), `/en/user/login`, `/en/about/about-the-system`, and `/assets/themes/lara-light-blue/theme.css`.
   - Verify former-default super-admin login fails (`400`), then provision a temporary test super admin and confirm `POST /en/admin/login` → `302` → `GET /en/admin/country-accounts` (`200`) displays the restored country accounts.

---

## 5. Final Cleanup & Report

1. Remove all Phase 2 and temporary resources:
   ```bash
   docker rm -f -v delta-upgrade-app delta-upgrade-db
   docker network rm delta-upgrade-net
   docker rmi delta-binary-test:local
   rm -f /tmp/Dockerfile.delta-binary-test /tmp/restore.log
   ```
2. Verify `docker ps -a --filter name=delta-`, `docker network ls --filter name=delta-`, `docker images`, and `git status --short` show no leftover test resources or repo modifications.
3. Report:
   - **Initial vs. Final DB Version** (`dts_system_info.version_no`) for both Fresh Installation and Upgrade.
   - **Pass/Fail Matrix** across all checks.
   - **Row-Count Integrity** table (pre- vs. post-upgrade).
   - **Findings / Defects** discovered in `./dts_shared_binary` or install/upgrade scripts.
   - **Cleanup Confirmation** (explicitly excluding any plaintext passwords or raw bcrypt hashes).
