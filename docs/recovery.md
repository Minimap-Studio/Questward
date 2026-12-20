# Database recovery

How to back up the Questward database, restore it, and undo a migration. The database is Supabase Postgres. Migrations live in `supabase/migrations/`; each has a rollback script of the same name in `supabase/rollback/`.

What is tested: migrations apply to an empty database, and each rollback undoes exactly its migration (`ui/tests/db/migrations.test.ts` runs up, down one at a time, and up again). What is not: backups and restores against a hosted project. No restore drill has been run yet; that belongs to B019 and B029. There is no paid point-in-time recovery, so a backup is only as recent as your last dump.

## Back up

Get the database connection string from the Supabase dashboard (Project settings, Database). Treat it as a secret: keep it in your shell, not in a file in this repo.

```bash
# Schema and data, as plain SQL. Run before every migration and every release.
supabase db dump --db-url "$DATABASE_URL" -f backup-schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only --use-copy -f backup-data.sql
```

Store the two files somewhere private and outside the repo, and note the date. They contain users' quests, so handle them like the live data. Users and sessions in `auth` are not part of a `public` dump; keep the project's own backups from the Supabase dashboard for those.

## Restore

Restore into an empty database: a new Supabase project, or a local one from `supabase start`. Never restore over a project in use.

```bash
psql "$NEW_DATABASE_URL" -f backup-schema.sql
psql "$NEW_DATABASE_URL" -f backup-data.sql
```

Then check that the data came back (row counts of `quests` and `subquests` against the old project), sign in, and point Vercel's `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` at the new project only once it looks right. Users must exist in `auth.users` before the data loads, because every row belongs to one; recreate them with the same ids, or restore the whole project from the dashboard backup instead.

## Roll back a migration

Roll back newest first, one migration at a time, with a fresh backup taken first. A rollback drops the columns and tables its migration added, so **the data in them is lost**. Each script says what it deletes in its first lines.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f supabase/rollback/<timestamp>_<name>.sql
```

Then remove that migration from the Supabase migration history so a later push applies it again:

```bash
supabase migration repair --db-url "$DATABASE_URL" --status reverted <timestamp>
```

Order, newest first:

0. `20261223000000_commitments.sql` (B005; deletes every decision event and commitment revision; subquests keep their status and roles, and B004's `release_slot` and `complete_subquest` come back. Deploy the matching older code first: it calls neither `activate_subquest` nor the `/api/commitments` routes)
1. `20261220000000_quest_stage_editor.sql` (deletes every stage's capabilities; archived stages become ordinary stages again, and nothing else is lost)
2. `20261217000200_subquests_and_milestones.sql`
3. `20261217000100_stages_and_skills.sql`
4. `20261217000000_quest_foundation.sql` (renames `quests.owner_id` back to `user_id`; the app code at this version needs `owner_id`, so deploy the matching older code first)
5. `20261214000000_create_quests.sql` (deletes every quest)

If a rollback fails halfway, `--single-transaction` leaves the database as it was. Restore from the backup instead of editing by hand.

## Adding a migration

Every new migration needs a rollback script with the same file name, and `ui/types/database.ts` updated to match. The tests fail if either is missing.
