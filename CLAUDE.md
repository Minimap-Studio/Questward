# Questward

Read `docs/prd.md` first: it is the product spec. Where it is silent on a product decision, a price, copy, a credential or an external account, do not guess. Ask.

## How work gets here

Tasks live in the Questward project in Todoist. `devloop` (a service on the homelab, `apc-homelab/docs/devloop.md` in `homelab-toolbox`) refines each task into a spec, codes it, has a separate Claude session review it, fixes what the review finds, and opens a PR into `develop`. A human reviews, merges into `develop`, runs it, and merges `develop` into `main` to release.

- `main` is what has been released. `develop` is the integration branch. Never push to either. Work happens on `claude/task-<id>` branches and reaches `develop` only through a reviewed PR.
- Do not commit, push or open PRs yourself when devloop is driving. It does that after you finish.

## Rules

- Implement the acceptance criteria in the task and nothing else.
- Every behavior change comes with tests. A test must fail without the change.
- Run the commands below before you say you are done, and fix what you broke.
- Never commit secrets. New environment variables go in `.env.example` with placeholder values, and are documented in the PR.
- Do not edit `.github/`, `CLAUDE.md`, `CODEOWNERS` or any `.env*` file. devloop refuses those changes.
- Keep changes small and reviewable. A task that needs more than a day of work should be split, and the split proposed as a question.

## Commands

The app lives in `ui/`. CI runs the npm scripts that exist in its `package.json`: `lint`, `typecheck`, `test`. Keep those names. Run them from the repo root with `--prefix`:

```bash
npm --prefix ui ci
npm --prefix ui run lint
npm --prefix ui run typecheck
npm --prefix ui test
```

The boilerplate starts with no `typecheck` or `test` script and no test runner. Until a task adds them, CI only lints.

## Stack

Next.js (App Router) and TypeScript from the ShipFast boilerplate, in `ui/`. The database and auth are Supabase (Postgres, and magic-link sign-in through Supabase Auth, invite-only). The boilerplate's MongoDB and NextAuth are not used. Deploys are on Vercel with the project root at `ui/`. Schema changes are SQL migrations in `ui/supabase/migrations/`, and every user-owned table needs row-level security and cross-user tests. Tests run on Vitest, with RLS tested in PGlite. Resend and PostHog are still only planned; see `docs/prd.md`.
