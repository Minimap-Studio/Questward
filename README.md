# Questward

Minimap Studio. Product spec: [docs/prd.md](docs/prd.md).

## How we work

Tasks live in the Questward project in Todoist. `devloop` runs every 30 minutes on the homelab. It refines tasks from **MVP Backlog**, codes the ones in **Ready**, reviews and fixes its own work, and opens a PR into `develop`.

| Branch | Meaning |
|---|---|
| `main` | Released. |
| `develop` | Integration. PRs from devloop land here after you review them. |
| `claude/task-<id>` | One branch per Todoist task, owned by devloop. |

1. Review the PR on GitHub and merge it into `develop`.
2. Pull `develop` and run it.
3. When you are ready to release, open a PR from `develop` into `main` and merge it with a **merge commit**, not a squash. devloop moves tasks to Live Production by checking that their commits are on `main`, and a squash hides them.

To answer a question devloop asked, add a comment on the Todoist task. See `apc-homelab/docs/devloop.md` in `homelab-toolbox` for the full flow.

## One-time setup

- [ ] Create `develop` from `main`, or let devloop create it on its first run.
- [ ] Branch protection on `main` and `develop`: require a PR, require the **Tests passed** check, block force pushes.
- [ ] Repository secret `CLAUDE_CODE_OAUTH_TOKEN`, used by the Claude PR review workflow (`claude setup-token` makes one).
- [ ] Commit the app in `ui/` as normal files: delete `ui/.git` first, or it becomes an embedded repository that GitHub cannot clone. ShipFast is a paid, private codebase, so keep this repo private.
- [ ] Decide database and auth (the boilerplate ships with MongoDB and NextAuth) and record it in `docs/prd.md` and `CLAUDE.md`.
- [ ] Fill in `docs/prd.md`.
