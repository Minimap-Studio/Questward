// Response types and the one place where the database's SQLSTATEs become HTTP
// answers for cycles (B006). Nothing the database says is passed on: its messages
// can quote user content.
//
//   QW400 invalid input   QW404 not found     QW002 stale cycle
//   QW003 a project no longer holds its role  QW004 over capacity, not acknowledged
//   23505 a concurrent start won (one current cycle per user)
import type { Cadence } from "./dates";
import type { Role } from "./schema";

export type CycleCommitment = {
  role: Role;
  subquestId: string;
  title: string;
  outcomes: string[];
  allocationMinutes: number;
  routineMinutes: number;
};

export type CyclePlan = {
  cadence: Cadence;
  startDate: string;
  reviewDate: string;
  timezone: string;
  availableMinutes: number;
  commitments: CycleCommitment[];
};

export type Cycle = {
  id: string;
  cadence: Cadence;
  startDate: string;
  reviewDate: string;
  timezone: string;
  availableMinutes: number;
  status: "current" | "replaced";
  overCapacityAcknowledged: boolean;
  createdAt: string;
};

export type CurrentCycle =
  | {
      cycle: Cycle;
      original: CyclePlan;
      current: CyclePlan;
      revisionNo: number;
      reviewReady: boolean;
    }
  | { cycle: null; original: null; current: null; revisionNo: 0; reviewReady: false };

export type CycleErrorCode =
  | "unauthorized"
  | "invalid_input"
  | "not_found"
  | "stale_state"
  | "capacity_exceeded"
  | "server_error";

export type CycleError = {
  error: string;
  code: CycleErrorCode;
  fieldErrors?: Record<string, string>;
};

export const COPY = {
  notFound: "Not found.",
  invalid: "Check the highlighted fields.",
  stale: "Your plan or your active projects changed. Review them and start again.",
  capacity: "This plan needs more minutes than you have. Acknowledge it to continue.",
} as const;

export const errorBody = (
  code: CycleErrorCode,
  error: string,
  extra: Partial<CycleError> = {}
): CycleError => ({ error, code, ...extra });

type DbError = { code?: string };

/** The HTTP status and body for a database error, or null if it is not one of ours. */
export function mapDbError(error: unknown): { status: number; body: CycleError } | null {
  const { code } = (error ?? {}) as DbError;

  switch (code) {
    case "QW404":
      return { status: 404, body: errorBody("not_found", COPY.notFound) };
    case "QW002":
    case "QW003":
    case "23505":
      return { status: 409, body: errorBody("stale_state", COPY.stale) };
    case "QW004":
      return { status: 409, body: errorBody("capacity_exceeded", COPY.capacity) };
    case "QW400":
      return { status: 400, body: errorBody("invalid_input", COPY.invalid) };
  }
  // Bad values the database itself refuses (class 22, check violations).
  if (code === "23514" || code?.startsWith("22")) {
    return { status: 400, body: errorBody("invalid_input", COPY.invalid) };
  }
  return null;
}
