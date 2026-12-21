"use client";

// Supporting routines (B010): a routine per project of the current cycle, its planned
// time, pausing, and recording a practice. Requests use callApi, not libs/api.ts: that
// client redirects on 401 and toasts every error, which would throw away what the user
// typed. Every outcome comes back as a value, so no failure can unmount a form.
//
// Nothing here counts missed sessions: a day with no practice shows nothing at all.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { signInPath } from "@/libs/auth/safe-next";
import { toOffsetIso } from "@/libs/journal/schema";
import { callApi } from "@/libs/quests/client";
import type {
  PracticeEntry,
  Routine,
  RoutineCommitment,
  RoutineError,
  RoutinesList,
} from "@/libs/routines/contract";
import {
  WEEKDAYS,
  budgetWarning,
  createRoutineSchema,
  describeDays,
  describeFrequency,
  fieldErrorsOf,
  practiceSchema,
  updateRoutineSchema,
  type PracticeKind,
} from "@/libs/routines/schema";

type Load = "loading" | "error" | "ready";

const asError = (error: unknown) => (error ?? null) as RoutineError | null;
const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : null);

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="font-semibold block">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm opacity-70">
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${id}-error`} className="text-error text-sm">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, hint: boolean, error?: string) =>
  [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;

// What the person can say about the failure, with their input left where it is.
function failureMessage(status: number, error: RoutineError | null, what: string) {
  if (status === 401) {
    return "You are signed out. Your input is still here. Sign in again in a new tab, then try again.";
  }
  if (status === 404) return `${what} was not found. Reload and try again. Your input is still here.`;
  if (status === 409) return error?.error ?? "This changed somewhere else. Your input is still here.";
  if (status === 400) return "Check the highlighted fields. Nothing was saved.";
  return "Something went wrong. Your input is still here. Try again.";
}

// Routine form ---------------------------------------------------------------------

type RoutineDraft = {
  name: string;
  cue: string;
  weekdays: number[];
  sessionMinutes: string;
  minimumVersion: string;
  startTime: string;
  timezone: string;
};

const EMPTY_ROUTINE: RoutineDraft = {
  name: "",
  cue: "",
  weekdays: [],
  sessionMinutes: "",
  minimumVersion: "",
  startTime: "",
  timezone: "",
};

const draftOf = (r: Routine): RoutineDraft => ({
  name: r.name,
  cue: r.cue,
  weekdays: r.weekdays,
  sessionMinutes: String(r.sessionMinutes),
  minimumVersion: r.minimumVersion,
  startTime: r.startTime ?? "",
  timezone: r.timezone ?? "",
});

function RoutineForm({
  commitment,
  routine,
  onSaved,
  onCancel,
  reload,
}: {
  commitment: RoutineCommitment;
  routine: Routine | null;
  onSaved: () => void;
  onCancel: () => void;
  reload: () => Promise<RoutinesList | null>;
}) {
  const [draft, setDraft] = useState<RoutineDraft>(routine ? draftOf(routine) : EMPTY_ROUTINE);
  const [revision, setRevision] = useState(routine?.revision ?? 1);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const prefix = `routine-${commitment.id}-${routine?.id ?? "new"}`;
  const set = <K extends keyof RoutineDraft>(key: K, value: RoutineDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const weekdayError = Object.entries(errors).find(([key]) => key.startsWith("weekdays"))?.[1];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;

    const minutes = wholeNumber(draft.sessionMinutes);
    const payload = {
      ...(routine ? { revision } : { commitmentId: commitment.id }),
      name: draft.name,
      cue: draft.cue,
      weekdays: draft.weekdays,
      // Not a number: let the schema say so under the field.
      sessionMinutes: minutes ?? Number.NaN,
      minimumVersion: draft.minimumVersion,
      startTime: draft.startTime,
      timezone: draft.timezone,
    };
    const parsed = (routine ? updateRoutineSchema : createRoutineSchema).safeParse(payload);
    if (!parsed.success) {
      setErrors(fieldErrorsOf(parsed.error));
      setMessage("Check the highlighted fields. Nothing was saved.");
      return;
    }

    setErrors({});
    setMessage(null);
    setSaving(true);
    const result = await callApi<Routine>(
      routine ? `/api/routines/${routine.id}` : "/api/routines",
      { method: routine ? "PUT" : "POST", body: parsed.data }
    );
    setSaving(false);

    if (result.ok) return onSaved();

    const error = asError(result.error);
    if (result.status === 400 && error?.fieldErrors) setErrors(error.fieldErrors);
    setMessage(failureMessage(result.status, error, "This routine"));
    if (result.status === 409 && routine) {
      // Take the latest revision so the next save can go through, and keep the typed text.
      const latest = await reload();
      const fresh = latest?.commitments.flatMap((c) => c.routines).find((r) => r.id === routine.id);
      if (fresh) setRevision(fresh.revision);
    }
  }

  const toggleDay = (day: number) =>
    set(
      "weekdays",
      draft.weekdays.includes(day) ? draft.weekdays.filter((d) => d !== day) : [...draft.weekdays, day]
    );

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={routine ? `Edit ${routine.name}` : `Add a routine to ${commitment.title}`}
      className="space-y-4 rounded-box border border-base-300 p-4"
    >
      <h4 className="font-bold">{routine ? "Edit routine" : "Add a routine"}</h4>

      <Field id={`${prefix}-name`} label="Routine name" error={errors.name}>
        <input
          id={`${prefix}-name`}
          className="input input-bordered w-full"
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          aria-invalid={!!errors.name}
          aria-describedby={describedBy(`${prefix}-name`, false, errors.name)}
        />
      </Field>
      <Field
        id={`${prefix}-cue`}
        label="Cue"
        hint="What tells you it is time, such as “after coffee”."
        error={errors.cue}
      >
        <input
          id={`${prefix}-cue`}
          className="input input-bordered w-full"
          value={draft.cue}
          onChange={(e) => set("cue", e.target.value)}
          aria-invalid={!!errors.cue}
          aria-describedby={describedBy(`${prefix}-cue`, true, errors.cue)}
        />
      </Field>

      <fieldset
        className="space-y-1"
        aria-describedby={weekdayError ? `${prefix}-days-error` : undefined}
      >
        <legend className="font-semibold">Days</legend>
        <div className="flex flex-wrap gap-3">
          {WEEKDAYS.map((day) => (
            <label key={day.value} className="flex items-center gap-1">
              <input
                type="checkbox"
                className="checkbox"
                aria-label={day.long}
                checked={draft.weekdays.includes(day.value)}
                onChange={() => toggleDay(day.value)}
              />
              <span aria-hidden="true">{day.short}</span>
            </label>
          ))}
        </div>
        {weekdayError && (
          <p id={`${prefix}-days-error`} className="text-error text-sm">
            {weekdayError}
          </p>
        )}
      </fieldset>

      <Field
        id={`${prefix}-minutes`}
        label="Minutes per session"
        error={errors.sessionMinutes}
      >
        <input
          id={`${prefix}-minutes`}
          inputMode="numeric"
          className="input input-bordered w-full"
          value={draft.sessionMinutes}
          onChange={(e) => set("sessionMinutes", e.target.value)}
          aria-invalid={!!errors.sessionMinutes}
          aria-describedby={describedBy(`${prefix}-minutes`, false, errors.sessionMinutes)}
        />
      </Field>
      <Field
        id={`${prefix}-minimum`}
        label="Minimum version"
        hint="The smallest version that still counts on a busy day."
        error={errors.minimumVersion}
      >
        <input
          id={`${prefix}-minimum`}
          className="input input-bordered w-full"
          value={draft.minimumVersion}
          onChange={(e) => set("minimumVersion", e.target.value)}
          aria-invalid={!!errors.minimumVersion}
          aria-describedby={describedBy(`${prefix}-minimum`, true, errors.minimumVersion)}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id={`${prefix}-start`}
          label="Start time (optional)"
          hint="Local time, like 07:30."
          error={errors.startTime}
        >
          <input
            id={`${prefix}-start`}
            type="time"
            className="input input-bordered w-full"
            value={draft.startTime}
            onChange={(e) => set("startTime", e.target.value)}
            aria-invalid={!!errors.startTime}
            aria-describedby={describedBy(`${prefix}-start`, true, errors.startTime)}
          />
        </Field>
        <Field
          id={`${prefix}-zone`}
          label="Time zone (optional)"
          hint="Needed with a start time."
          error={errors.timezone}
        >
          <input
            id={`${prefix}-zone`}
            className="input input-bordered w-full"
            placeholder="America/New_York"
            value={draft.timezone}
            onChange={(e) => set("timezone", e.target.value)}
            aria-invalid={!!errors.timezone}
            aria-describedby={describedBy(`${prefix}-zone`, true, errors.timezone)}
          />
        </Field>
      </div>

      {message && (
        <p role="alert" className="text-error">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Saving…" : routine ? "Save routine" : "Add routine"}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Practice form --------------------------------------------------------------------

const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

function PracticeForm({
  routine,
  onSaved,
  onCancel,
}: {
  routine: Routine;
  onSaved: Dispatch<PracticeEntry>;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<PracticeKind>("full");
  const [actual, setActual] = useState("");
  const [notes, setNotes] = useState("");
  const [when, setWhen] = useState(localNow);
  // One id per form, kept across retries, so a retry after a lost answer saves once.
  const requestId = useRef<string>("");
  if (!requestId.current) requestId.current = crypto.randomUUID();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const prefix = `practice-${routine.id}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;

    const payload = {
      clientRequestId: requestId.current,
      kind,
      occurredAt: toOffsetIso(when),
      actualMinutes: actual.trim() === "" ? null : (wholeNumber(actual) ?? Number.NaN),
      notes,
    };
    const parsed = practiceSchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(fieldErrorsOf(parsed.error));
      setMessage("Check the highlighted fields. Nothing was saved.");
      return;
    }

    setErrors({});
    setMessage(null);
    setSaving(true);
    const result = await callApi<{ entry: PracticeEntry }>(`/api/routines/${routine.id}/practice`, {
      method: "POST",
      body: parsed.data,
    });
    setSaving(false);

    if (result.ok && result.data) return onSaved(result.data.entry);

    const error = asError(result.error);
    if (result.status === 400 && error?.fieldErrors) setErrors(error.fieldErrors);
    setMessage(failureMessage(result.status, error, "This routine"));
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={`Record practice for ${routine.name}`}
      className="space-y-4 rounded-box border border-base-300 p-4"
    >
      <h4 className="font-bold">Record practice</h4>
      <fieldset className="space-y-1">
        <legend className="font-semibold">What did you do?</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            className="radio"
            name={`${prefix}-kind`}
            checked={kind === "full"}
            onChange={() => setKind("full")}
          />
          Full session
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            className="radio"
            name={`${prefix}-kind`}
            checked={kind === "minimum"}
            onChange={() => setKind("minimum")}
          />
          <span className="break-words">Minimum version: {routine.minimumVersion}</span>
        </label>
        {errors.kind && <p className="text-error text-sm">{errors.kind}</p>}
      </fieldset>

      <Field
        id={`${prefix}-actual`}
        label="Actual minutes (optional)"
        hint="Leave empty if you did not keep track. It is not the planned time."
        error={errors.actualMinutes}
      >
        <input
          id={`${prefix}-actual`}
          inputMode="numeric"
          className="input input-bordered w-full"
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          aria-invalid={!!errors.actualMinutes}
          aria-describedby={describedBy(`${prefix}-actual`, true, errors.actualMinutes)}
        />
      </Field>
      <Field id={`${prefix}-when`} label="When" error={errors.occurredAt}>
        <input
          id={`${prefix}-when`}
          type="datetime-local"
          className="input input-bordered w-full"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          aria-invalid={!!errors.occurredAt}
          aria-describedby={describedBy(`${prefix}-when`, false, errors.occurredAt)}
        />
      </Field>
      <Field id={`${prefix}-notes`} label="Notes (optional)" error={errors.notes}>
        <textarea
          id={`${prefix}-notes`}
          className="textarea textarea-bordered w-full"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          aria-invalid={!!errors.notes}
          aria-describedby={describedBy(`${prefix}-notes`, false, errors.notes)}
        />
      </Field>

      {message && (
        <p role="alert" className="text-error">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Saving…" : "Save practice"}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Screen ---------------------------------------------------------------------------

type Open =
  | { kind: "add"; commitmentId: string }
  | { kind: "edit"; routineId: string }
  | { kind: "practice"; routineId: string }
  | null;

function RoutineCard({
  routine,
  busy,
  onPractice,
  onEdit,
  onToggle,
}: {
  routine: Routine;
  busy: boolean;
  onPractice: () => void;
  onEdit: () => void;
  onToggle: () => void;
}) {
  const paused = routine.status === "paused";
  return (
    <li className="rounded-box bg-base-100 p-3 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold break-words">{routine.name}</h4>
        {paused && <span className="badge">Paused</span>}
      </div>
      <p className="break-words">Cue: {routine.cue}</p>
      <p>
        {describeDays(routine.weekdays)}. {describeFrequency(routine.weekdays, routine.sessionMinutes)}
      </p>
      <p className="break-words">Minimum version: {routine.minimumVersion}</p>
      {routine.startTime && (
        <p>
          Starts at {routine.startTime} ({routine.timezone})
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {!paused && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onPractice} disabled={busy}>
            Record practice
            <span className="sr-only"> for {routine.name}</span>
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={onEdit} disabled={busy}>
          Edit<span className="sr-only"> {routine.name}</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={onToggle} disabled={busy}>
          {paused ? "Resume" : "Pause"}
          <span className="sr-only"> {routine.name}</span>
        </button>
      </div>
    </li>
  );
}

export default function RoutinesScreen() {
  const [load, setLoad] = useState<Load>("loading");
  const [signedOut, setSignedOut] = useState(false);
  const [data, setData] = useState<RoutinesList | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Fetches what is true now. It never touches a form's own fields.
  const refresh = useCallback(async () => {
    const result = await callApi<RoutinesList>("/api/routines");
    if (result.status === 401) {
      setSignedOut(true);
      return null;
    }
    if (!result.ok || !result.data) return null;
    setSignedOut(false);
    setData(result.data);
    return result.data;
  }, []);

  const start = useCallback(async () => {
    setLoad("loading");
    setLoad((await refresh()) ? "ready" : "error");
  }, [refresh]);

  useEffect(() => {
    void start();
  }, [start]);

  async function toggle(routine: Routine) {
    if (busy) return;
    setBusy(true);
    setRowError(null);
    setNotice(null);
    const next = routine.status === "paused" ? "active" : "paused";
    const result = await callApi<Routine>(`/api/routines/${routine.id}/status`, {
      method: "POST",
      body: { revision: routine.revision, status: next },
    });
    setBusy(false);
    if (result.ok) {
      await refresh();
      return;
    }
    setRowError(failureMessage(result.status, asError(result.error), "This routine"));
    if (result.status === 409) await refresh();
  }

  if (load === "loading") {
    return (
      <p role="status" className="opacity-70">
        Loading your routines…
      </p>
    );
  }

  if (load === "error" || !data) {
    return (
      <div role="alert" className="space-y-3">
        <p>
          {signedOut
            ? "You are signed out. Sign in again to see your routines."
            : "Could not load your routines."}
        </p>
        {signedOut ? (
          <Link className="btn btn-primary" href={signInPath("/dashboard/routines")} target="_blank">
            Sign in
          </Link>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => void start()}>
            Try again
          </button>
        )}
      </div>
    );
  }

  if (!data.cycle) {
    return (
      <div className="space-y-3">
        <p>You have no current cycle. Routines support the projects of a cycle.</p>
        <Link className="btn btn-primary" href="/dashboard/cycle">
          Start a cycle
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {notice && (
        <p role="status" className="rounded-box bg-base-200 p-3">
          {notice}
        </p>
      )}
      {rowError && (
        <p role="alert" className="text-error">
          {rowError}
        </p>
      )}

      {data.commitments.map((commitment) => {
        const warning = budgetWarning(commitment.plannedMinutes, commitment.routineMinutes);
        const active = commitment.routines.filter((r) => r.status === "active");
        const paused = commitment.routines.filter((r) => r.status === "paused");
        const adding = open?.kind === "add" && open.commitmentId === commitment.id;

        const renderCard = (routine: Routine) => (
          <div key={routine.id} className="space-y-3">
            <ul>
              <RoutineCard
                routine={routine}
                busy={busy}
                onPractice={() => {
                  setNotice(null);
                  setOpen({ kind: "practice", routineId: routine.id });
                }}
                onEdit={() => {
                  setNotice(null);
                  setOpen({ kind: "edit", routineId: routine.id });
                }}
                onToggle={() => void toggle(routine)}
              />
            </ul>
            {open?.kind === "edit" && open.routineId === routine.id && (
              <RoutineForm
                commitment={commitment}
                routine={routine}
                reload={refresh}
                onCancel={() => setOpen(null)}
                onSaved={() => {
                  setOpen(null);
                  setNotice("Routine saved.");
                  void refresh();
                }}
              />
            )}
            {open?.kind === "practice" && open.routineId === routine.id && (
              <PracticeForm
                routine={routine}
                onCancel={() => setOpen(null)}
                onSaved={(entry) => {
                  setOpen(null);
                  setNotice(
                    entry.practiceKind === "minimum"
                      ? "Minimum version recorded."
                      : "Full session recorded."
                  );
                }}
              />
            )}
          </div>
        );

        return (
          <section
            key={commitment.id}
            aria-labelledby={`commitment-${commitment.id}`}
            className="space-y-3 rounded-box bg-base-200 p-4"
          >
            <h2 id={`commitment-${commitment.id}`} className="text-xl font-bold break-words">
              {commitment.role === "primary" ? "Primary" : "Secondary"}: {commitment.title}
            </h2>
            <p>
              Planned routine time: {commitment.plannedMinutes} minutes a week. Your plan set aside{" "}
              {commitment.routineMinutes} of its {commitment.allocationMinutes} minutes for routines.
            </p>
            {warning && (
              <p role="status" className="rounded-box bg-warning/20 p-3">
                {warning} Nothing is blocked; change a routine or your next cycle if you want them to
                match.
              </p>
            )}

            {commitment.routines.length === 0 && (
              <p className="opacity-70">No routines yet for this project.</p>
            )}
            {active.map(renderCard)}
            {paused.length > 0 && (
              <>
                <h3 className="font-semibold">Paused</h3>
                {paused.map(renderCard)}
              </>
            )}

            {adding ? (
              <RoutineForm
                commitment={commitment}
                routine={null}
                reload={refresh}
                onCancel={() => setOpen(null)}
                onSaved={() => {
                  setOpen(null);
                  setNotice("Routine added.");
                  void refresh();
                }}
              />
            ) : (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setNotice(null);
                  setOpen({ kind: "add", commitmentId: commitment.id });
                }}
              >
                Add a routine<span className="sr-only"> to {commitment.title}</span>
              </button>
            )}
          </section>
        );
      })}

      <p className="text-sm opacity-70">
        Routines belong to the cycle they were added to. If you replace this cycle, they stay with
        it and you add the ones you want again.
      </p>
    </div>
  );
}
