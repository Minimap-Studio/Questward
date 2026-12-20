// The commitments contract (B005): request schemas, response types and the one
// place where the database's SQLSTATEs become HTTP answers. Routes, forms and any
// future CLI share it, so every entry point applies the same checks.
//
// The database raises fixed messages with these SQLSTATEs (see
// supabase/migrations/20261223000000_commitments.sql):
//   QW404 not found, QW001 capacity, QW002 stale revision, QW003 invalid state,
//   QW400 invalid input.
// Nothing the database says is passed on: its messages can quote user content.
import { z } from "zod";
import { fieldErrorsOf, optional, uuid } from "@/libs/quests/schema";

export const ROLES = ["primary", "secondary"] as const;
export const RELEASE_TARGETS = ["paused", "completed", "archived"] as const;
export const REASON_MAX = 500;

export type Role = (typeof ROLES)[number];
export type ReleaseTarget = (typeof RELEASE_TARGETS)[number];

// Unknown keys, such as a user id, are dropped: the owner is the session user.
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const role = z.enum(ROLES);

export const activateSchema = z.object({ subquestId: uuid, role, revision });

export const releaseSchema = z.object({
  subquestId: uuid,
  to: z.enum(RELEASE_TARGETS),
  revision,
  reason: optional(REASON_MAX),
});

export const replaceSchema = z.object({
  outgoingId: uuid,
  incomingId: uuid,
  role,
  revision,
  reason: optional(REASON_MAX),
});

export type ActivateInput = z.output<typeof activateSchema>;
export type ReleaseInput = z.output<typeof releaseSchema>;
export type ReplaceInput = z.output<typeof replaceSchema>;

export { fieldErrorsOf };

// What the API returns.
export type Commitment = {
  id: string;
  title: string;
  questId: string;
  questTitle: string;
  stageId: string;
  role: Role;
};

export type Commitments = {
  revision: number;
  primary: Commitment | null;
  secondary: Commitment | null;
};

export type CommitmentErrorCode =
  | "unauthorized"
  | "not_found"
  | "invalid"
  | "stale"
  | "capacity"
  | "invalid_state"
  | "server_error";

export type CommitmentError = {
  error: string;
  code: CommitmentErrorCode;
  fieldErrors?: Record<string, string>;
  // With a 409: what the caller has now, and the revision to send next.
  commitments?: Commitments;
};

export const COPY = {
  notFound: "Not found.",
  invalid: "Check the highlighted fields.",
  stale: "Your commitments changed. Review them and confirm again.",
  capacity: "You already have a primary and a secondary project.",
  primaryRequired: "Your first active project must be primary.",
  incompleteMilestones:
    "This project has pending milestones. Complete it from its own page, where you can say why.",
  invalidState: "This project cannot change that way right now.",
} as const;

export const errorBody = (
  code: CommitmentErrorCode,
  error: string,
  extra: Partial<CommitmentError> = {}
): CommitmentError => ({ error, code, ...extra });

type DbError = { code?: string; message?: string };

/** The HTTP status and body for a database error, or null if it is not one of ours. */
export function mapDbError(error: unknown): { status: number; body: CommitmentError } | null {
  const { code, message } = (error ?? {}) as DbError;

  switch (code) {
    case "QW404":
      return { status: 404, body: errorBody("not_found", COPY.notFound) };
    case "QW001":
      return { status: 409, body: errorBody("capacity", COPY.capacity) };
    case "QW002":
      return { status: 409, body: errorBody("stale", COPY.stale) };
    case "QW003": {
      const copy =
        message === "primary_required"
          ? COPY.primaryRequired
          : message === "incomplete_milestones"
            ? COPY.incompleteMilestones
            : COPY.invalidState;
      return { status: 409, body: errorBody("invalid_state", copy) };
    }
    case "QW400":
      return { status: 400, body: errorBody("invalid", COPY.invalid) };
  }
  // Bad values the database itself refuses (class 22, check violations).
  if (code === "23514" || code?.startsWith("22")) {
    return { status: 400, body: errorBody("invalid", COPY.invalid) };
  }
  return null;
}
