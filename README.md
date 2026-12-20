# Questward

Minimap Studio. Product spec: [docs/prd.md](docs/prd.md).

## How we work

Tasks live in the Questward project in Todoist. `devloop` runs every 30 minutes on the homelab. It refines tasks from **MVP Backlog**, codes the ones in **Ready**, reviews and fixes its own work, and opens a PR into `develop`.

| Branch | Meaning |
|---|---|
| `main` | Released. |
| `develop` | Integration. PRs from devloop land here after you review them. |

1. Review the PR on GitHub and merge it into `develop`.
2. Pull `develop` and run it.
3. When you are ready to release, open a PR from `develop` into `main` and merge it with a **merge commit**, not a squash. devloop moves tasks to Live Production by checking that their commits are on `main`, and a squash hides them.

To answer a question devloop asked, add a comment on the Todoist task. See `apc-homelab/docs/devloop.md` in `homelab-toolbox` for the full flow.
