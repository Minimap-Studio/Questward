"use client";

// Start a cycle (B006 part A): the current cycle or the form to start one, and the
// replace flow. Requests use callApi, not libs/api.ts: that client redirects on 401
// and toasts every error, which would throw away what the user typed. Every outcome
// comes back as a value, so no failure can unmount the form.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { signInPath } from "@/libs/auth/safe-next";
import { callApi } from "@/libs/quests/client";
import type { Commitments } from "@/libs/commitments/contract";
import type { CurrentCycle } from "@/libs/cycles/contract";
import { reviewDate, todayIn, type Cadence } from "@/libs/cycles/dates";
import { LIMITS, fieldErrorsOf, plannedMinutes, startCycleSchema } from "@/libs/cycles/schema";

const CADENCE_LABEL: Record<Cadence, string> = { two_week: "Two weeks", month: "One calendar month" };

type Load = "loading" | "error" | "ready";

type ProjectDraft = { outcomes: string; allocation: string; routine: string };
const EMPTY_DRAFT: ProjectDraft = { outcomes: "", allocation: "", routine: "0" };

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : null);

// One outcome per line, blank lines dropped.
const outcomeLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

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

function CycleSummary({ data, onReplace }: { data: Extract<CurrentCycle, { cycle: object }>; onReplace: () => void }) {
  const { cycle, current } = data;
  return (
    <section aria-labelledby="current-cycle" className="space-y-4 rounded-box bg-base-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="current-cycle" className="text-xl font-bold">
          Your current cycle
        </h2>
        {data.reviewReady && <span className="badge badge-warning">Ready for review</span>}
      </div>
      {data.reviewReady && (
        <p>
          Your review date ({cycle.reviewDate}) has come. Nothing else happens by itself: this cycle
          stays current until you replace it.
        </p>
      )}
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <dt className="font-semibold">Cadence</dt>
          <dd>{CADENCE_LABEL[cycle.cadence]}</dd>
        </div>
        <div>
          <dt className="font-semibold">Starts</dt>
          <dd>{cycle.startDate}</dd>
        </div>
        <div>
          <dt className="font-semibold">Review date</dt>
          <dd>{cycle.reviewDate}</dd>
        </div>
        <div>
          <dt className="font-semibold">Time zone</dt>
          <dd className="break-words">{cycle.timezone}</dd>
        </div>
        <div>
          <dt className="font-semibold">Available time</dt>
          <dd>{cycle.availableMinutes} minutes a week</dd>
        </div>
        <div>
          <dt className="font-semibold">Planned time</dt>
          <dd>{plannedMinutes(current.commitments)} minutes a week</dd>
        </div>
      </dl>
      {cycle.overCapacityAcknowledged && (
        <p className="text-sm">You started this plan knowing it is over your available time.</p>
      )}
      <ul className="space-y-3">
        {current.commitments.map((c) => (
          <li key={c.subquestId} className="rounded-box bg-base-100 p-3 space-y-1">
            <p className="font-semibold break-words">
              {c.role === "primary" ? "Primary" : "Secondary"}: {c.title}
            </p>
            <p>
              {c.allocationMinutes} minutes a week
              {c.routineMinutes > 0 ? `, of which ${c.routineMinutes} routine` : ""}
            </p>
            <ul className="list-disc space-y-1 pl-5">
              {c.outcomes.map((outcome, i) => (
                <li key={i} className="whitespace-pre-wrap break-words">
                  {outcome}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <button type="button" className="btn" onClick={onReplace}>
        Replace this cycle
      </button>
    </section>
  );
}

export default function CycleScreen() {
  const [load, setLoad] = useState<Load>("loading");
  const [data, setData] = useState<CurrentCycle | null>(null);
  const [commitments, setCommitments] = useState<Commitments | null>(null);
  const [replacing, setReplacing] = useState(false);

  // The form. It lives here, above every state that can change, so a failure
  // never resets it.
  const [cadence, setCadence] = useState<Cadence>("two_week");
  const [timezone, setTimezone] = useState("UTC");
  const [startDate, setStartDate] = useState<string | null>(null);
  const [available, setAvailable] = useState("");
  const [primary, setPrimary] = useState<ProjectDraft>(EMPTY_DRAFT);
  const [secondary, setSecondary] = useState<ProjectDraft>(EMPTY_DRAFT);
  const [useSecondary, setUseSecondary] = useState(true);
  const [acknowledge, setAcknowledge] = useState(false);
  const [reason, setReason] = useState("");

  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  // Fetches what is true now. It never touches the form's own fields.
  const refresh = useCallback(async () => {
    const [cycle, mine] = await Promise.all([
      callApi<CurrentCycle>("/api/cycles/current"),
      callApi<Commitments>("/api/commitments"),
    ]);
    if (cycle.status === 401 || mine.status === 401) {
      return "signed_out" as const;
    }
    if (!cycle.ok || !mine.ok || !cycle.data || !mine.data) return "error" as const;
    setData(cycle.data);
    setCommitments(mine.data);
    return "ok" as const;
  }, []);

  const [signedOut, setSignedOut] = useState(false);

  const start = useCallback(async () => {
    setLoad("loading");
    const result = await refresh();
    setSignedOut(result === "signed_out");
    setLoad(result === "ok" ? "ready" : "error");
  }, [refresh]);

  useEffect(() => {
    // The browser's time zone is the default, and stays editable.
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    void start();
  }, [start]);

  const hasCurrent = !!data?.cycle;
  const effectiveStart = startDate ?? todayIn(timezone) ?? "";
  const review = reviewDate(cadence, effectiveStart);

  const primaryProject = commitments?.primary ?? null;
  const secondaryProject = commitments?.secondary ?? null;
  const withSecondary = !!secondaryProject && useSecondary;

  const allocation = (draft: ProjectDraft) => wholeNumber(draft.allocation) ?? 0;
  const needed = plannedMinutes([
    { allocationMinutes: allocation(primary) },
    ...(withSecondary ? [{ allocationMinutes: allocation(secondary) }] : []),
  ]);
  const availableMinutes = wholeNumber(available);
  const overCapacity = availableMinutes !== null && needed > availableMinutes;

  function buildPayload() {
    const errors: Record<string, string> = {};
    const whole = (key: string, text: string, min: number) => {
      const n = wholeNumber(text);
      if (n === null || n < min) errors[key] = min > 0 ? "Enter a whole number above zero." : "Enter a whole number, or 0.";
      return n ?? 0;
    };

    const availableValue = whole("availableMinutes", available, 1);
    const drafts = [
      { role: "primary" as const, id: primaryProject?.id, draft: primary },
      ...(withSecondary && secondaryProject
        ? [{ role: "secondary" as const, id: secondaryProject.id, draft: secondary }]
        : []),
    ];
    const items = drafts.map(({ role, id, draft }, i) => ({
      role,
      subquestId: id ?? "",
      outcomes: outcomeLines(draft.outcomes),
      allocationMinutes: whole(`commitments.${i}.allocationMinutes`, draft.allocation, 1),
      routineMinutes: whole(`commitments.${i}.routineMinutes`, draft.routine || "0", 0),
    }));

    const payload = {
      cadence,
      startDate: effectiveStart,
      timezone,
      availableMinutes: availableValue,
      commitments: items,
      acknowledgeOverCapacity: acknowledge,
      expectedCurrentCycleId: data?.cycle?.id ?? null,
      replaceReason: hasCurrent ? reason.trim() : undefined,
    };

    const parsed = startCycleSchema.safeParse(payload);
    if (!parsed.success) {
      for (const [key, text] of Object.entries(fieldErrorsOf(parsed.error))) {
        errors[key] ??= text;
      }
    }
    if (hasCurrent && !reason.trim()) errors.replaceReason = "Say why you are replacing this cycle.";
    if (todayIn(timezone) === null) errors.timezone = "Choose a time zone from the list.";
    else if (effectiveStart && effectiveStart < todayIn(timezone)!) {
      errors.startDate = "The start date cannot be in the past.";
    }
    return { errors, payload };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;

    const { errors, payload } = buildPayload();
    setFieldErrors(errors);
    setMessage(null);
    if (Object.keys(errors).length > 0) {
      setMessage("Check the highlighted fields. Nothing was saved.");
      return;
    }

    setSaving(true);
    const result = await callApi<CurrentCycle>("/api/cycles", { method: "POST", body: payload });
    setSaving(false);

    if (result.ok && result.data) {
      setData(result.data);
      setReplacing(false);
      setReason("");
      setAcknowledge(false);
      void refresh();
      return;
    }

    // Everything below keeps the form as it is.
    const code = result.error?.code as string | undefined;
    if (result.status === 401) {
      setMessage("You are signed out. Your input is still here. Sign in again in a new tab, then start the cycle.");
    } else if (result.status === 400 && result.error?.fieldErrors) {
      setFieldErrors(result.error.fieldErrors);
      setMessage("Check the highlighted fields. Nothing was saved.");
    } else if (result.status === 404) {
      setMessage("One of your projects or cycles was not found. Reload your projects and try again. Your input is still here.");
      void refresh();
    } else if (result.status === 409 && code === "capacity_exceeded") {
      setMessage("This plan is over your available time. Tick the box to continue, or change the plan.");
    } else if (result.status === 409) {
      // Someone else (another tab, B005's screen) changed the cycle or the projects.
      setMessage("Your current cycle or your active projects changed. Review them below, then start again. Your input is still here.");
      void refresh();
    } else if (result.status === 0) {
      setMessage("Could not reach the server. Your input is still here. Try again.");
    } else {
      setMessage("Something went wrong. Your input is still here. Try again.");
    }
  }

  if (load === "loading") {
    return (
      <p role="status" aria-live="polite">
        Loading your cycle…
      </p>
    );
  }

  if (load === "error" || !data || !commitments) {
    return (
      <div role="alert" className="alert alert-error flex-wrap">
        <span>
          {signedOut ? "You are signed out." : "Couldn't load your cycle."}
        </span>
        {signedOut ? (
          <Link className="btn btn-sm" href={signInPath("/dashboard/cycle")} target="_blank" rel="noreferrer">
            Sign in
          </Link>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => void start()}>
            Try again
          </button>
        )}
      </div>
    );
  }

  const showForm = !hasCurrent || replacing;

  return (
    <div className="space-y-8">
      {data.cycle && <CycleSummary data={data} onReplace={() => setReplacing(true)} />}

      {showForm && !primaryProject && (
        <section className="space-y-3 rounded-box bg-base-200 p-4">
          <h2 className="text-xl font-bold">You need an active primary project</h2>
          <p>
            A cycle is built on your active projects. Open a project and choose Activate to make it
            your primary, then come back here.
          </p>
          <Link className="btn btn-primary" href="/dashboard/quests">
            Choose a project
          </Link>
        </section>
      )}

      {showForm && primaryProject && (
        <form onSubmit={submit} noValidate className="space-y-6" aria-labelledby="cycle-form-title">
          <h2 id="cycle-form-title" className="text-xl font-bold">
            {hasCurrent ? "Replace your current cycle" : "Start a cycle"}
          </h2>
          {hasCurrent && (
            <p>
              The current cycle and everything recorded in it is kept. This starts a new cycle in its
              place, and your reason is saved with the old one.
            </p>
          )}

          <fieldset className="space-y-2">
            <legend className="font-semibold">How long is the cycle?</legend>
            {(["two_week", "month"] as const).map((value) => (
              <label key={value} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="cadence"
                  className="radio"
                  value={value}
                  checked={cadence === value}
                  onChange={() => setCadence(value)}
                />
                <span>{CADENCE_LABEL[value]}</span>
              </label>
            ))}
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="startDate" label="Start date" error={fieldErrors.startDate}>
              <input
                id="startDate"
                type="date"
                className="input input-bordered w-full"
                value={effectiveStart}
                onChange={(e) => setStartDate(e.target.value)}
                aria-invalid={!!fieldErrors.startDate}
                aria-describedby={describedBy("startDate", false, fieldErrors.startDate)}
              />
            </Field>
            <Field
              id="timezone"
              label="Time zone"
              hint="Your dates are counted in this time zone."
              error={fieldErrors.timezone}
            >
              <input
                id="timezone"
                list="timezones"
                className="input input-bordered w-full"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                aria-invalid={!!fieldErrors.timezone}
                aria-describedby={describedBy("timezone", true, fieldErrors.timezone)}
              />
              <datalist id="timezones">
                {(typeof Intl.supportedValuesOf === "function"
                  ? Intl.supportedValuesOf("timeZone")
                  : []
                ).map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </Field>
          </div>

          <p role="status" aria-live="polite" className="rounded-box bg-base-200 p-3">
            {review ? (
              <>
                <span className="font-semibold">Review date: {review}</span>. You will be ready to
                review this cycle then. Nothing starts or becomes overdue by itself.
              </>
            ) : (
              "Pick a start date to see your review date."
            )}
          </p>

          <Field
            id="available"
            label="Minutes available each week"
            hint="This is never changed for you."
            error={fieldErrors.availableMinutes}
          >
            <input
              id="available"
              type="number"
              inputMode="numeric"
              min={1}
              max={LIMITS.minutes}
              className="input input-bordered w-full sm:w-48"
              value={available}
              onChange={(e) => setAvailable(e.target.value)}
              aria-invalid={!!fieldErrors.availableMinutes}
              aria-describedby={describedBy("available", true, fieldErrors.availableMinutes)}
            />
          </Field>

          {[
            { key: "primary", index: 0, project: primaryProject, draft: primary, set: setPrimary },
            ...(secondaryProject
              ? [{ key: "secondary", index: 1, project: secondaryProject, draft: secondary, set: setSecondary }]
              : []),
          ].map(({ key, index, project, draft, set }) => {
            const off = key === "secondary" && !useSecondary;
            const p = `commitments.${index}`;
            return (
              <fieldset key={key} className="space-y-4 rounded-box border border-base-300 p-4">
                <legend className="px-1 font-semibold break-words">
                  {key === "primary" ? "Primary project" : "Secondary project"}: {project.title}
                </legend>
                {key === "secondary" && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="checkbox"
                      checked={useSecondary}
                      onChange={(e) => setUseSecondary(e.target.checked)}
                    />
                    <span>Include this project in the cycle</span>
                  </label>
                )}
                {!off && (
                  <>
                    <Field
                      id={`${key}-outcomes`}
                      label="Intended outcomes"
                      hint={`One per line, 1 to ${LIMITS.outcomes}, up to ${LIMITS.outcome} characters each.`}
                      error={fieldErrors[`${p}.outcomes`]}
                    >
                      <textarea
                        id={`${key}-outcomes`}
                        rows={3}
                        className="textarea textarea-bordered w-full"
                        value={draft.outcomes}
                        onChange={(e) => set({ ...draft, outcomes: e.target.value })}
                        aria-invalid={!!fieldErrors[`${p}.outcomes`]}
                        aria-describedby={describedBy(`${key}-outcomes`, true, fieldErrors[`${p}.outcomes`])}
                      />
                    </Field>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Field
                        id={`${key}-allocation`}
                        label="Minutes each week"
                        error={fieldErrors[`${p}.allocationMinutes`]}
                      >
                        <input
                          id={`${key}-allocation`}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={LIMITS.minutes}
                          className="input input-bordered w-full"
                          value={draft.allocation}
                          onChange={(e) => set({ ...draft, allocation: e.target.value })}
                          aria-invalid={!!fieldErrors[`${p}.allocationMinutes`]}
                          aria-describedby={describedBy(`${key}-allocation`, false, fieldErrors[`${p}.allocationMinutes`])}
                        />
                      </Field>
                      <Field
                        id={`${key}-routine`}
                        label="Of which routine minutes"
                        hint="Already part of the minutes above, not added."
                        error={fieldErrors[`${p}.routineMinutes`]}
                      >
                        <input
                          id={`${key}-routine`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={LIMITS.minutes}
                          className="input input-bordered w-full"
                          value={draft.routine}
                          onChange={(e) => set({ ...draft, routine: e.target.value })}
                          aria-invalid={!!fieldErrors[`${p}.routineMinutes`]}
                          aria-describedby={describedBy(`${key}-routine`, true, fieldErrors[`${p}.routineMinutes`])}
                        />
                      </Field>
                    </div>
                  </>
                )}
              </fieldset>
            );
          })}
          {fieldErrors.commitments && <p className="text-error text-sm">{fieldErrors.commitments}</p>}

          {overCapacity && (
            <div role="alert" className="alert alert-warning flex-col items-start">
              <p>
                This plan needs {needed} minutes a week, but you have {availableMinutes}.
              </p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="checkbox mt-1"
                  checked={acknowledge}
                  onChange={(e) => setAcknowledge(e.target.checked)}
                />
                <span>I understand this plan is over my available time.</span>
              </label>
            </div>
          )}

          {hasCurrent && (
            <Field
              id="reason"
              label="Why are you replacing this cycle?"
              hint={`Required, up to ${LIMITS.reason} characters.`}
              error={fieldErrors.replaceReason}
            >
              <textarea
                id="reason"
                rows={3}
                className="textarea textarea-bordered w-full"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={!!fieldErrors.replaceReason}
                aria-describedby={describedBy("reason", true, fieldErrors.replaceReason)}
              />
            </Field>
          )}

          {message && (
            <div role="alert" className="alert alert-error flex-wrap">
              <span>{message}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving || (overCapacity && !acknowledge)}
            >
              {saving ? "Saving…" : hasCurrent ? "Replace cycle" : "Start cycle"}
            </button>
            {hasCurrent && (
              <button type="button" className="btn" disabled={saving} onClick={() => setReplacing(false)}>
                Keep current cycle
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
