---
name: corvus-sqlite-migration
description: >-
  Safe procedure for adding or modifying SQLite schema migrations in Corvus.
  Use when creating a new migration under apps/server/src/store/migrations/,
  changing database tables or columns, or backfilling data in data/corvus.db.
---

# SQLite Migration Workflow

`pnpm dev` watches `apps/server/src` and restarts the server automatically,
running any pending SQL migrations against the real `data/corvus.db`. Follow
this sequence before adding a migration file.

## Migration rules (`apps/server/src/store/migrate.ts`)

- Place files in `apps/server/src/store/migrations/` named `00NN-<kebab-name>.sql`.
  Numbering must be contiguous with no gaps or duplicates.
- Do **not** include `BEGIN`, `COMMIT`, or `PRAGMA foreign_keys` in the SQL file:
  `migrate()` runs all pending files in one transaction, temporarily disables
  `foreign_keys` (so table rebuilds do not cascade-delete referencing rows), and
  after each file runs `PRAGMA foreign_key_check` and advances
  `PRAGMA user_version`.
- Never edit an already-applied migration once merged; add a new numbered file.

## Steps

1. **Check for a running dev server:**
   ```sh
   ss -ltnp | grep 4321
   ```
   If the server is running and `data/corvus.db` exists, pause before writing
   into `apps/server/src/store/migrations/`.

2. **Back up the real database** (when `data/corvus.db` exists):
   ```sh
   mkdir -p data/backups
   node -e "
     import { DatabaseSync } from 'node:sqlite';
     const db = new DatabaseSync('data/corvus.db', { readOnly: true });
     db.exec(\"VACUUM INTO 'data/backups/corvus-$(date +%Y%m%d-%H%M%S).db'\");
   "
   ```

3. **Test on a copy first:**
   Draft the migration SQL and test it against a copy of `data/corvus.db` (or in
   `apps/server/src/store/store.test.ts` with `openMemoryDb()` / a temp copy)
   before putting it in `apps/server/src/store/migrations/` while a live server
   is watching. Ask the user before triggering an auto-migration on their live
   database if `:4321` is active.

4. **Add migration tests:**
   Cover the new schema or backfill behavior in
   `apps/server/src/store/store.test.ts` (including verifying migration from
   prior schema state when changing existing tables).

5. **Update docs and verify:**
   - Update the `Data model` schema summary in `docs/design.md`.
   - Run `pnpm check`.

## Deployed database

Pushing to `main` deploys to the always-on host (see `docs/deploy.md`), where
the migration runs unattended on startup. Before pushing a migration:

- Test it against a copy of the deployed database
  (`scp akademos:.local/share/corvus/corvus.db /tmp/`), not only the local one.
- Prefer additive changes (new tables/columns with defaults). A failed deploy
  rolls back the code and restores the pre-deploy backup, but any writes made
  between the migration and the rollback are lost.
