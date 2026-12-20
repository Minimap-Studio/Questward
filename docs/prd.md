# Questward product spec

> This file is the source of truth devloop reads before refining or building anything. Each PR adds the product decisions it settles, so this file matches what is built on `develop`. Sections still holding placeholder text are undecided: devloop asks product questions on tasks instead of guessing. Fill in the parts a task depends on; it does not need to be finished first.

## Summary
Questward helps people pursue long-term ambitions, not manage a global to-do list. A **quest** is an ambition, a **stage** is a developmental focus within it, a **subquest** is a bounded project, and a **milestone** is an observable outcome. A user may have only one primary and one optional secondary subquest active at a time, across all their quests.

## Users and jobs to be done
- Who uses it, and what are they trying to get done?

## MVP scope
What must exist at launch. One line per capability. Link each to the Todoist tasks that build it.

- Private sign-in and per-user quests (B001).
- Quest and stage editor: create a quest with an ordered path of stages and edit it without losing recorded work (B003).
- Subquests and milestones: turn a stage into a bounded project with observable milestones, and complete it explicitly (B004).

## Out of scope for the MVP
What is deliberately left for v1 and v2.

- Passwords, social logins other than Google, and self-service sign-up (B001).
- Subscription permissions (B001).
- For subquests (B004): activating or assigning slots (B005), pausing or replacing (B014), linking evidence to milestones and skills or uploads (B013), editing, deleting or reordering after creation (only appending a milestone), reopening, XP, tasks, recurring chores, and automatic quest or stage completion.
- In the editor (B003): restoring archived stages, deleting or archiving quests, editing or deleting skills, drag and drop, branching paths, AI generation, offline drafts, stage activation and readiness assessment (B009).

## Key flows
Sign-up and sign-in, the core loop, payment if any. One short section per flow, with the states a screen can be in.

### Sign-in and private access (B001)
- **Invite-only.** Accounts are created by the owner in the Supabase dashboard. Signing in never creates an account, and sign-ups are disabled in Supabase.
- **Google or email magic link.** There is no password sign-in. "Sign in with Google" uses Supabase's Google provider and the same `/api/auth/callback` as the magic link, and returns to the page that was asked for. Sign-ups stay disabled, so a Google account works only for an email the owner already added; any other Google account is refused, and the user returns to `/signin` with "That Google sign-in did not work. Use the Google account you were invited with, or request a magic link." For the magic link, an unknown address gets the same "Check your emails!" message as a known one, so the form doesn't reveal who has an account. Other failures show an error and keep the typed address.
- **Private area.** Everything under `/dashboard` is private. A signed-out visit goes to `/signin` and, after signing in, returns to the page that was asked for. Only destinations inside `/dashboard` are honored; anything else lands on `/dashboard`. A failed or expired link, or a failed Google sign-in, returns to `/signin` with an error.
- **Sessions.** A refresh keeps a valid session. Sign-out does a full page load, so no quest content or unsent text survives, even through the Back button. If the signed-in account changes or signs out in another tab, an open private page reloads or goes to sign-in.
- **Dashboard.** A link to "Your quests". The title form and list of B001 moved into the quest list and editor below.

### Quest and stage editor (B003)
- **Your quests** (`/dashboard/quests`): the user's own quests, most recently changed first, each linking to its editor, with a deadline when it has one. States: loading, empty ("No quests yet. Start with an ambition you care about."), load error with Retry, signed out with a sign-in link. **New quest** opens an empty editor.
- **One form for new and existing quests.** Required: title (120 characters), purpose, and at least one stage with a name. Optional: audience and a deadline, which may be any date, past included, and is never forced. A stage has a name (120), purpose, capabilities, suggested pilot (2000 each) and readiness criteria (500 each, text required). At most 20 stages on the path and 20 criteria per stage. Saving creates or updates everything at once; **saving never activates a stage, subquest or project**.
- **Order.** Stages keep the order they were saved in. Each has **Move up** and **Move down** buttons named for the stage, so the whole path can be edited with the keyboard. Ids do not change on rename or reorder, so anything pointing at a stage keeps pointing at it.
- **Skills.** Per stage: tick from the user's own skills or add one by name (a name the user already has, in any case, is that skill). Another user's skill cannot be linked.
- **Removing a stage.** A stage never saved is just removed. A saved stage nothing points at can be **deleted**. A stage with recorded work (a subquest points at it) can only be **archived**: after confirming and saving, it and everything referencing it stay, shown apart under "Archived stages" marked `Archived`. Archived stages are read-only and cannot be restored yet. A quest always keeps at least one non-archived stage.
- **Errors never lose input.** Empty or whitespace-only required text shows an error on that field, linked to it for screen readers, and focus moves to the first one. A stale save (someone saved first) is refused with 409: the editor keeps its input, says so, and offers **Reload latest (discards your edits)**. Network and server errors keep the input and offer a retry; a signed-out save offers a sign-in link that opens in a new tab.

### Progression map (B008)
- **Page** (`/dashboard/quests/[questId]/map`, linked from the editor): the quest's non-archived stages in saved order, as a connected **Path** or an ordered **List** (a toggle of real buttons). Both views offer the same stages, statuses and details, and work by keyboard; the selected stage is marked with `aria-pressed`. Details sit beside the path on wide screens and below on narrow ones. No modal, no drag.
- **Status.** Exactly one text status per stage, in this order: **Current** (the quest's current stage), else **Completed** (has a completion time), else **Available to try** (the user's own assessment), else **Later**. Never by color or icon alone. A completed stage that is current again shows Current and still shows its completion date.
- **Read-only.** Selecting a stage (including a Later one) or switching views writes nothing and makes no request. There is no activation or "make current" control; that is B009. The initial selection is the current stage, else the first.
- **Details.** Purpose, Capabilities, Suggested pilot, Readiness criteria, Evidence, Remaining questions. Empty fields say "Not added yet"; no evidence says "No evidence linked yet". Evidence is what is linked to the stage or to a skill linked to it; adding it changes no current stage or subquest. Evidence addresses are links only for `http` and `https`; otherwise plain text. User text is shown as text.
- **States.** No stages: "This quest has no stages yet." with a link to the editor. No current stage: none is marked Current. Load failure: "Couldn't load this map." with **Try again**, which fetches `GET /api/quests/[questId]/map`. Signed out: redirect to sign-in (401 from the endpoint). A missing or another user's quest is not found (404); a malformed id is 400 from the endpoint and not found on the page.
- **Out of scope here.** Creating or editing evidence and remaining questions (B013), per-criterion gap analysis (B021), XP, percentages, gates and unlock animations.

### Subquests and milestones (B004)
- **Where.** Each saved, non-archived stage card in the quest editor links to **Subquests in {stage}** (`/dashboard/quests/[questId]/stages/[stageId]`): the stage's subquests (title, status, "1 of 3 milestones complete"), the empty state "No subquests in this stage yet.", and **New subquest**. A subquest has its own page (`…/subquests/[subquestId]`). An archived stage lists its subquests but takes no new ones.
- **Creating.** Title (120 characters) and intended outcome (2000) are required; effort (`small`, `medium`, `large`), deadline (a date, past allowed) and importance (`low`, `medium`, `high`) are optional. 1 to 20 milestones, each with a title (120) and an outcome statement (2000), saved in the order entered, which can be changed with up and down buttons before saving. Saving creates a `backlog` subquest: it takes no slot, and activating one is B005's. Saving is all or nothing.
- **After creating.** The only change before completion is appending a milestone (**Add milestone**). Editing, deleting, reordering and reopening do not exist yet.
- **Completing a milestone** is an explicit action with optional evidence and notes (2000 each, plain text: shown as text, never as markup or a link). Doing it again, one after the other or at the same time, changes nothing and returns the first completion, with its original time, evidence and notes.
- **Completing a subquest** is explicit too, with optional evidence and notes, and works for `backlog` and `active` subquests. Completing every milestone does **not** complete it, and completing it never completes its quest or stage.
  - With pending milestones, nothing changes at first: the page lists them in the dialog "Some milestones are not complete" ("They will stay pending. Why are you completing this subquest now?"). **Complete anyway** needs a non-blank explanation (2000), which is stored as a **decision**; the pending milestones stay `pending`. If the pending list changed in the meantime the answer is 409 and the page reloads, keeping what was typed.
  - Completing again returns the stored result: no second decision, no second promotion, and different input is ignored.
  - A completed subquest is read-only: its evidence, notes, completion time, milestones and explanation stay readable; milestones cannot be added or completed.
  - Completing an **active primary** frees its slot and promotes the user's active secondary, from any quest, to primary, in the same transaction; if any step fails, nothing changes. Completing a secondary leaves the primary alone, and completing a backlog subquest moves no slot.
- **Errors never lose input.** A failed save or completion keeps everything typed, shows the error and re-enables the button; the button is disabled while a request is in flight.

## Data model
The main entities and how they relate. Note which data is personal.

- **Ownership rule.** Every user-owned record belongs to exactly one user, taken from the signed-in session, never from submitted data. Row-level security enforces it in the database, and nested records must share their parent's owner. Each task that adds a table adds its own security rules and cross-user tests.
- **Quest** (B001, extended by B002): title (1–120 characters in the editor, 200 in the database, not just spaces), purpose, audience, optional deadline, status (`active`, `paused`, `completed` or `archived`; several quests can be active), current stage, created and updated dates. Personal. Deleting a user deletes everything below.
- **Stage** (B002, extended by B003): belongs to one quest. Title (shown as the stage name), purpose, capabilities, position (unique within the quest), pilot suggestion, completion time, whether the user has assessed it as available, and an archived time. A quest's current stage must be one of its own stages. **Referenced** means another record points at the stage; today that is a subquest, and later tasks (milestones, journal, evidence, decisions) extend one database function, `stage_is_referenced`. A referenced stage cannot be deleted by any path: the database itself refuses a direct DELETE with 23503. Deleting a quest or user still removes their stages. A quest's current-stage pointer does not count as a reference: deleting that stage clears it (B009 decides what choosing a stage means).
  - **Readiness criteria**: ordered lines on a stage, each assessed by the user as `not_assessed` (default), `not_met` or `met`.
  - **Remaining questions** (B008): an optional list of text on a stage (up to 20), shown on the map; no editing yet.
  - **Evidence link** (B008): a label and optional web address attached to a stage, a skill or both, private to its owner. A stage with evidence linked directly can be archived but not deleted. No create/edit screen yet (B013).
  - **Skills**: a user's own named capabilities, unique per user ignoring case, linked to stages (a skill links to a stage once).
  - **Display status** (a database view): `current` if it is the quest's current stage, else `completed` if it has a completion time, else `available` if the user assessed it so, else `later`.
- **Subquest** (B002): a bounded project in one stage of one quest. Title and outcome (required), importance (`low`, `medium`, `high`, optional), optional deadline, effort as free text, status (`backlog` by default, `active`, `paused`, `archived`, `completed`). Subquests can depend on other subquests of the same user; depending on itself is rejected, and longer loops are not checked yet.
  - **Active roles.** `active_role` (`primary` or `secondary`) is set if and only if the status is `active`. Across all of a user's quests there can be at most one active primary and one active secondary. There are no slots or fractional slots.
  - **Completion (B004).** `completed_at` is set if and only if the status is `completed`, together with optional completion evidence and notes (2000 characters each). A completed subquest holds no role. The API limits stricter than the database: title 120 (database 200), outcome 2000 (database 5000), and effort is one of `small`, `medium`, `large` (stored as text).
  - **Milestone**: an ordered, observable outcome of a subquest, with a title, outcome and completion time. Position is unique within the subquest. A milestone is `pending` until `completed_at` is set; the row itself is the single completion record, with optional evidence and notes (2000 each).
  - **Decision** (`subquest_decisions`, B004): why a subquest was completed with milestones pending. One per subquest: explanation (2000), the ids of the milestones that stayed pending, created time. Clients can read and (through the completion function) add their own; nobody updates or deletes one. Later tasks that record decisions extend this table rather than adding another.
  - **Database functions (B004)**, all running as the signed-in user, never taking a user id: `create_subquest`, `add_milestone`, `complete_milestone`, `complete_subquest` and `release_slot` (with no active primary and an active secondary, the secondary becomes primary; B005 and B014 reuse it). Each raises a fixed message with SQLSTATE `P0002` (not found), `P0409` (conflict) or `P0400` (invalid).
- **Editing and history.** Quests, stages, criteria, skills, subquests and milestones carry a revision that starts at 1 and goes up on every update, with an updated time. A client that sends the revision it read (`update … where id = … and revision = …`) changes nothing if someone else got there first. Nothing here is append-only yet; cycle snapshots and journal history are later slices.
- **Not built yet.** Cycles, commitments and routines (slice 2); journal entries, evidence links and cycle reviews (slice 3).
- **What the database refuses.** Rows that point at another user's parent, or at the wrong parent (a subquest whose stage is in another quest, a current stage from another quest), are rejected by the database itself, not only by row-level security. Errors keep their standard codes so features can map them: duplicates and a taken active role are 23505 (409); bad references are 23503 and bad values are 23514 (400).
- **Recovery.** See `docs/recovery.md` for backups, restores and rolling back migrations.
- **API behavior.** Signed out: 401. Another user's record or a missing one, and a malformed id: the same 404, so ids can't be probed. Invalid input: 400, with a message per field under its path (`stages.2.name`). Stale state, capacity conflicts or deleting a referenced stage: 409 (`code` is `stale` or `referenced`). The owner is always the session user; a user id in a request is rejected. Database messages are never returned, and free text is never logged.
- **Subquest API (B004).** Under `/api/quests/[questId]/stages/[stageId]/subquests`: `GET` and `POST` (201) the list and create; `GET [subquestId]` (milestones in order, and the decision if any); `POST [subquestId]/milestones` (201); `POST [subquestId]/milestones/[milestoneId]/complete` (200); `POST [subquestId]/complete` (200). Every error is `{error, code}`: 401 `unauthorized`; 404 `not_found` for a missing or unowned resource, a mismatched quest, stage, subquest or milestone, and a malformed id; 400 `invalid` (with `fieldErrors`) for unknown keys (a user id included), over-long text, or 0 or more than 20 milestones; 409 `stale`, `completed`, `not_completable`, `stage_archived`, or `incomplete_milestones` with `pendingMilestones: [{id, title}]` when pending milestones were not confirmed. Confirming sends `confirmIncomplete`, `explanation` and `acknowledgedPendingIds` (exactly the pending ones). Titles, evidence and notes are never logged.
- **Saving a quest (B003).** One atomic database function, `save_quest`, runs as the signed-in user. Order of checks: the quest is yours (404), the revision matches (409), then the payload: it lists every non-archived stage that stays, and each other non-archived stage must be named in `archiveStageIds` or `deleteStageIds`. Leaving one out is a 400, never a delete. Any failure changes nothing. Routes: `GET`/`POST /api/quests`, `GET`/`PUT /api/quests/[questId]`, `GET`/`POST /api/skills`.

## Pricing and plans
Plans, limits, prices, trial rules.

## Integrations and accounts
External services the product needs, and who owns each account.

- **Supabase** (Postgres and Auth, including its built-in email sender for magic links). The owner creates the project, applies the migrations, disables sign-ups, adds users, and sets the redirect URLs for `/api/auth/callback` on localhost, preview and production. For Google sign-in the owner also creates a Google OAuth client, adds Supabase's callback URL to its authorized redirect URIs, and turns on the Google provider in Supabase with the client ID and secret. Until the provider is on, the Google button reports that it could not start.
- **Vercel** for deploys, with the project root at `ui/`. The owner sets `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` there.
- **PostHog** for analytics (not set up yet).

## Copy and brand
Name, tone, and where the final copy lives.

## Open questions
Decisions still to make. Move each into the right section once answered.
