# Review rules

Used by the Claude PR review workflow and by devloop's self-review before a PR opens. Flag real problems only.

## What Important means here

Reserve 🔴 Important for findings that would break behavior, leak data, or make a rollback hard:

- Logic that does not meet an acceptance criterion in the task, or breaks an existing behavior.
- Secrets, tokens or keys in code, logs, examples or test fixtures. Anything read from `.env*` that ends up committed.
- Missing or wrong authentication or authorization: routes, server actions or database access that a signed-out or different user can reach. Row-level-security policies that are missing or too broad.
- Injection (SQL, shell, HTML), unvalidated input at a trust boundary, open redirects.
- Personal data sent to a third party or written to logs. No emails, names or free-text user content in analytics events.
- Payment or webhook code that does not verify the signature, or is not idempotent.
- Database migrations that cannot be rolled back, lock a large table, or drop data without a note.

Style, naming and refactoring suggestions are 🟡 Nit at most.

## Always check

- Every acceptance criterion in the task is met, and nothing the task did not ask for was added.
- Behavior changes have tests that exercise the new behavior and at least one failure path, not only the happy path.
- Behavior changes that the product spec covers update `docs/prd.md`.
- Nothing under `.github/`, no `CLAUDE.md` and no `.env*` file changed unless the task is about that.
- Claims about behavior cite a `file:line` in the source, not an inference from a name.

## Cap the nits

Report at most five Nits. If there are more, say "plus N similar items" in the summary. If everything found is a Nit, lead the summary with "No blocking issues."

## Do not report

- Anything CI already enforces: lint and failing tests.
- Lockfiles, generated files and build output.
- Test-only code that intentionally breaks a production rule.
