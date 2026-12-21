// Response types and the one place where the database's SQLSTATEs become HTTP
// answers for routines (B010). Nothing the database says is passed on: its messages
// can quote user content.
//
//   QW400 invalid input   QW404 not found (missing or not the caller's)
//   QW002 stale revision  QW003 not active: the cycle was replaced, or the routine
//                         is paused, or its project is gone
import type { PracticeKind } from "./schema";

export type RoutineStatus = "active" | "paused";

export type Routine = {
  id: string;
  cycleId: string;
  commitmentId: string;
  name: string;
  cue: string;
  weekdays: number[];
  sessionMinutes: number;
  minimumVersion: string;
  startTime: string | null; // "07:30"
  timezone: string | null;
  status: RoutineStatus;
  weeklyMinutes: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type RoutineCommitment = {
  id: string;
  role: "primary" | "secondary";
  subquestId: string;
  title: string;
  allocationMinutes: number;
  /** What the cycle set aside for routines. Part of the allocation, never added to it. */
  routineMinutes: number;
  /** Weekly minutes of the active routines. */
  plannedMinutes: number;
  /** Planned is more than set aside. Only a warning: nothing is refused for it. */
  overBudget: boolean;
  routines: Routine[];
};

export type RoutinesList = {
  cycle: {
    id: string;
    status: "current" | "replaced";
    startDate: string;
    reviewDate: string;
    timezone: string;
  } | null;
  commitments: RoutineCommitment[];
};

export type PracticeEntry = {
  id: string;
  routineId: string;
  cycleId: string;
  questId: string;
  subquestId: string;
  practiceKind: PracticeKind;
  actualMinutes: number | null;
  occurredAt: string;
  body: string;
};

export type RoutineErrorCode =
  | "unauthorized"
  | "invalid"
  | "not_found"
  | "stale"
  | "not_active"
  | "server_error";

export type RoutineError = {
  error: string;
  code: RoutineErrorCode;
  fieldErrors?: Record<string, string>;
};

export const COPY = {
  notFound: "Not found.",
  invalid: "Check the highlighted fields.",
  stale: "This routine changed somewhere else. Reload it and try again.",
  notActive:
    "This routine can no longer be changed: its cycle was replaced, it is paused, or its project is gone.",
} as const;

export const errorBody = (
  code: RoutineErrorCode,
  error: string,
  extra: Partial<RoutineError> = {}
): RoutineError => ({ error, code, ...extra });

type DbError = { code?: string };

/** The HTTP status and body for a database error, or null if it is not one of ours. */
export function mapDbError(error: unknown): { status: number; body: RoutineError } | null {
  const { code } = (error ?? {}) as DbError;

  switch (code) {
    case "QW404":
      return { status: 404, body: errorBody("not_found", COPY.notFound) };
    case "QW002":
      return { status: 409, body: errorBody("stale", COPY.stale) };
    case "QW003":
      return { status: 409, body: errorBody("not_active", COPY.notActive) };
    case "QW400":
      return { status: 400, body: errorBody("invalid", COPY.invalid) };
  }
  // Bad values the database itself refuses (class 22, check violations).
  if (code === "23514" || code === "23502" || code?.startsWith("22")) {
    return { status: 400, body: errorBody("invalid", COPY.invalid) };
  }
  return null;
}
