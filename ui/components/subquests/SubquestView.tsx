"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import config from "@/config";
import ResumeNote from "@/components/journal/ResumeNote";
import ConfirmDialog from "@/components/quests/ConfirmDialog";
import { ActivateDialog, ReleaseDialog } from "./CommitmentDialogs";
import { fieldErrorsOf } from "@/libs/quests/schema";
import {
  addMilestoneSchema,
  LIMITS,
  type Milestone,
  type SubquestDetail,
} from "@/libs/subquests/schema";
import { call, failureMessage, stagePath, subquestPath, subquestUrl } from "./api";

type State =
  | { status: "loading" }
  | { status: "ready"; detail: SubquestDetail }
  | { status: "notfound" }
  | { status: "error" }
  | { status: "signin" };

type Pending = { id: string; title: string }[];

const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const statusBadge = (status: string) => (status === "completed" ? "badge-success" : "badge-neutral");

const when =(iso: string | null) => (iso ? new Date(iso).toLocaleString() : "");

// Evidence, notes and explanations are plain text: React escapes them, and
// whitespace-pre-wrap keeps their line breaks. Nothing here becomes a link.
const PlainText = ({ label, value }: { label: string; value: string | null }) =>
  value ? (
    <p className="text-sm">
      <span className="font-medium">{label}: </span>
      <span className="whitespace-pre-wrap break-words">{value}</span>
    </p>
  ) : null;

const SubquestView = ({
  questId,
  stageId,
  subquestId,
}: {
  questId: string;
  stageId: string;
  subquestId: string;
}) => {
  const url = subquestUrl(questId, stageId, subquestId);
  const [state, setState] = useState<State>({ status: "loading" });
  const [message, setMessage] = useState<string | null>(null);

  // The commitment dialogs (B005): activate, or pause or archive an active project.
  const [dialog, setDialog] = useState<"activate" | "pause" | "archive" | null>(null);

  // Completing the subquest.
  const [evidence, setEvidence] = useState("");
  const [notes, setNotes] = useState("");
  const [completing, setCompleting] = useState(false);
  const [completeFailure, setCompleteFailure] = useState<string | null>(null);
  const [confirmPending, setConfirmPending] = useState<Pending | null>(null);
  const [explanation, setExplanation] = useState("");
  const [explanationError, setExplanationError] = useState<string | null>(null);
  const completeBusy = useRef(false);
  // After a completion the clicked button is gone; focus moves here instead.
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Completing one milestone: the id whose form is open, and what was typed.
  const [openMilestone, setOpenMilestone] = useState<string | null>(null);
  const [milestoneEvidence, setMilestoneEvidence] = useState("");
  const [milestoneNotes, setMilestoneNotes] = useState("");
  const [milestoneBusy, setMilestoneBusy] = useState(false);
  const [milestoneFailure, setMilestoneFailure] = useState<string | null>(null);

  // Adding a milestone.
  const [newTitle, setNewTitle] = useState("");
  const [newOutcome, setNewOutcome] = useState("");
  const [newErrors, setNewErrors] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [addFailure, setAddFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await call<SubquestDetail>(url);
    if (result.ok && result.data) setState({ status: "ready", detail: result.data });
    else if (result.status === 404) setState({ status: "notfound" });
    else if (result.status === 401) setState({ status: "signin" });
    else setState({ status: "error" });
  }, [url]);

  useEffect(() => {
    load();
  }, [load]);

  // A 409 means what is on screen is stale. Fetch the latest and keep the input.
  const refetch = async (note: string) => {
    setMessage(note);
    const result = await call<SubquestDetail>(url);
    if (result.ok && result.data) setState({ status: "ready", detail: result.data });
  };

  if (state.status === "loading") {
    return (
      <p role="status" className="opacity-70">
        Loading the subquest…
      </p>
    );
  }
  if (state.status === "notfound") {
    return (
      <p role="alert">
        Subquest not found.{" "}
        <Link className="link" href={stagePath(questId, stageId)}>
          Back to the stage
        </Link>
      </p>
    );
  }
  if (state.status === "signin") {
    return (
      <p role="alert">
        You are signed out.{" "}
        <a className="link" href={config.auth.loginUrl}>
          Sign in
        </a>{" "}
        to see this subquest.
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <div role="alert" className="alert alert-warning flex-wrap">
        <span>Could not load this subquest.</span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setState({ status: "loading" });
            load();
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  const { subquest, milestones, decision } = state.detail;
  const done = subquest.status === "completed";
  const replace = (detail: SubquestDetail) => setState({ status: "ready", detail });
  const replaceMilestone = (next: Milestone) =>
    replace({
      ...state.detail,
      milestones: state.detail.milestones.map((m) => (m.id === next.id ? next : m)),
    });

  const completeMilestone = async (milestone: Milestone, event: FormEvent) => {
    event.preventDefault();
    if (milestoneBusy) return;
    setMilestoneBusy(true);
    setMilestoneFailure(null);
    setMessage(null);

    const result = await call<{ milestone: Milestone }>(`${url}/milestones/${milestone.id}/complete`, {
      method: "POST",
      body: { evidence: milestoneEvidence, notes: milestoneNotes },
    });
    setMilestoneBusy(false);

    if (result.ok && result.data) {
      replaceMilestone(result.data.milestone);
      setOpenMilestone(null);
      setMilestoneEvidence("");
      setMilestoneNotes("");
      setMessage("Milestone completed.");
      headingRef.current?.focus();
    } else if (result.status === 409) {
      // The refetch banner already says what changed.
      await refetch(result.error?.error ?? "This subquest changed. The latest is shown.");
    } else {
      setMilestoneFailure(failureMessage(result, "Try again."));
    }
  };

  const addMilestone = async (event: FormEvent) => {
    event.preventDefault();
    if (adding) return;

    const parsed = addMilestoneSchema.safeParse({ title: newTitle, outcomeStatement: newOutcome });
    if (!parsed.success) {
      setNewErrors(fieldErrorsOf(parsed.error));
      return;
    }

    setAdding(true);
    setNewErrors({});
    setAddFailure(null);
    setMessage(null);

    const result = await call<{ milestone: Milestone }>(`${url}/milestones`, {
      method: "POST",
      body: parsed.data,
    });
    setAdding(false);

    if (result.ok && result.data) {
      replace({ ...state.detail, milestones: [...milestones, result.data.milestone] });
      setNewTitle("");
      setNewOutcome("");
    } else if (result.status === 409) {
      await refetch(result.error?.error ?? "This subquest changed. The latest is shown.");
    } else {
      if (result.status === 400 && result.error?.fieldErrors) setNewErrors(result.error.fieldErrors);
      setAddFailure(failureMessage(result, "Try again."));
    }
  };

  // First attempt: nothing confirmed. The server lists what is pending.
  // Second attempt (from the dialog): the same pending ids plus an explanation.
  const completeSubquest = async (pending?: Pending) => {
    if (completeBusy.current) return;
    completeBusy.current = true;
    setCompleting(true);
    setCompleteFailure(null);
    setExplanationError(null);
    setMessage(null);

    const result = await call<SubquestDetail>(`${url}/complete`, {
      method: "POST",
      body: pending
        ? {
            evidence,
            notes,
            confirmIncomplete: true,
            explanation,
            acknowledgedPendingIds: pending.map((m) => m.id),
          }
        : { evidence, notes },
    });

    completeBusy.current = false;
    setCompleting(false);

    if (result.ok && result.data) {
      replace(result.data);
      setConfirmPending(null);
      setOpenMilestone(null);
      setMessage("Subquest completed.");
      headingRef.current?.focus();
      return;
    }

    if (result.status === 409 && result.error?.code === "incomplete_milestones") {
      setConfirmPending(result.error.pendingMilestones ?? []);
      return;
    }
    if (result.status === 409) {
      // Stale: the milestones changed since the list was shown, or it is completed.
      setConfirmPending(null);
      await refetch(`${result.error?.error ?? "This subquest changed."} The latest is shown; your input is kept.`);
      return;
    }
    if (result.status === 400 && result.error?.fieldErrors?.explanation) {
      setExplanationError(result.error.fieldErrors.explanation);
      return;
    }
    const failure = failureMessage(result, "Try again.");
    if (confirmPending) setExplanationError(failure);
    else setCompleteFailure(failure);
  };

  const confirmAnyway = () => {
    if (!explanation.trim()) {
      setExplanationError("Explain why you are completing this subquest now.");
      return;
    }
    completeSubquest(confirmPending ?? []);
  };

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link className="link block" href={stagePath(questId, stageId)}>
          Back to the stage
        </Link>
        <h1 ref={headingRef} tabIndex={-1} className="text-3xl md:text-4xl font-extrabold break-words">
          {subquest.title}
        </h1>
        <p className="whitespace-pre-wrap break-words">{subquest.intendedOutcome}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className={`badge ${statusBadge(subquest.status)}`}>{label(subquest.status)}</span>
          {subquest.slot && <span className="badge">{label(subquest.slot)}</span>}
          {subquest.effort && <span>Effort: {label(subquest.effort)}</span>}
          {subquest.importance && <span>Importance: {label(subquest.importance)}</span>}
          {subquest.deadline && <span>Deadline: {subquest.deadline}</span>}
        </p>
        {(subquest.status === "backlog" || subquest.status === "paused") && (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setDialog("activate")}>
            Activate
          </button>
        )}
        {subquest.status === "active" && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-sm" onClick={() => setDialog("pause")}>
              Pause
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setDialog("archive")}>
              Archive
            </button>
          </div>
        )}
      </div>

      <ResumeNote subquestId={subquest.id} signInReturn={subquestPath(questId, stageId, subquestId)} />

      <ActivateDialog
        open={dialog === "activate"}
        subquest={{ id: subquest.id, title: subquest.title }}
        onClose={() => setDialog(null)}
        onChanged={() => load()}
      />
      <ReleaseDialog
        open={dialog === "pause" || dialog === "archive"}
        to={dialog === "archive" ? "archived" : "paused"}
        subquest={{ id: subquest.id, title: subquest.title }}
        onClose={() => setDialog(null)}
        onChanged={() => load()}
      />

      {message && (
        <p role="status" className="alert alert-info">
          {message}
        </p>
      )}

      <section aria-labelledby="milestones-heading" className="space-y-3">
        <h2 id="milestones-heading" className="text-xl font-bold">
          Milestones
        </h2>
        <ol className="space-y-3">
          {milestones.map((milestone, index) => {
            const isOpen = openMilestone === milestone.id;
            return (
              <li
                key={milestone.id}
                aria-label={`Milestone ${index + 1}: ${milestone.title}`}
                className="rounded-box bg-base-200 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold break-words">{milestone.title}</h3>
                  <span className={`badge ${statusBadge(milestone.status)}`}>{label(milestone.status)}</span>
                </div>
                <p className="whitespace-pre-wrap break-words">{milestone.outcomeStatement}</p>

                {milestone.status === "completed" && (
                  <div className="space-y-1">
                    <p className="text-sm opacity-70">Completed {when(milestone.completedAt)}</p>
                    <PlainText label="Evidence" value={milestone.evidence} />
                    <PlainText label="Notes" value={milestone.notes} />
                  </div>
                )}

                {milestone.status === "pending" && !done && !isOpen && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Complete milestone: ${milestone.title}`}
                    onClick={() => {
                      setOpenMilestone(milestone.id);
                      setMilestoneFailure(null);
                    }}
                  >
                    Complete milestone
                  </button>
                )}

                {isOpen && (
                  <form
                    onSubmit={(e) => completeMilestone(milestone, e)}
                    aria-label={`Complete milestone: ${milestone.title}`}
                    className="space-y-2"
                  >
                    <div>
                      <label className="font-medium" htmlFor={`m-${milestone.id}-evidence`}>
                        Evidence (optional)
                      </label>
                      <textarea
                        id={`m-${milestone.id}-evidence`}
                        className="textarea textarea-bordered w-full"
                        rows={2}
                        maxLength={LIMITS.text}
                        value={milestoneEvidence}
                        onChange={(e) => setMilestoneEvidence(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="font-medium" htmlFor={`m-${milestone.id}-notes`}>
                        Notes (optional)
                      </label>
                      <textarea
                        id={`m-${milestone.id}-notes`}
                        className="textarea textarea-bordered w-full"
                        rows={2}
                        maxLength={LIMITS.text}
                        value={milestoneNotes}
                        onChange={(e) => setMilestoneNotes(e.target.value)}
                      />
                    </div>
                    {milestoneFailure && (
                      <p role="alert" className="text-error text-sm">
                        {milestoneFailure}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" className="btn btn-sm btn-primary" disabled={milestoneBusy}>
                        {milestoneBusy && <span className="loading loading-spinner loading-xs"></span>}
                        Complete milestone
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={milestoneBusy}
                        onClick={() => setOpenMilestone(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ol>

        {!done && (
          <form
            onSubmit={addMilestone}
            noValidate
            aria-label="Add milestone"
            className="space-y-2 rounded-box border border-base-300 p-4"
          >
            <h3 className="font-bold">Add milestone</h3>
            <div>
              <label className="font-medium" htmlFor="add-milestone-title">
                Title
              </label>
              <input
                id="add-milestone-title"
                type="text"
                autoComplete="off"
                aria-required="true"
                aria-invalid={newErrors.title ? true : undefined}
                className="input input-bordered w-full"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
              {newErrors.title && <p className="text-error text-sm mt-1">{newErrors.title}</p>}
            </div>
            <div>
              <label className="font-medium" htmlFor="add-milestone-outcome">
                Outcome statement
              </label>
              <textarea
                id="add-milestone-outcome"
                aria-required="true"
                aria-invalid={newErrors.outcomeStatement ? true : undefined}
                className="textarea textarea-bordered w-full"
                rows={2}
                value={newOutcome}
                onChange={(e) => setNewOutcome(e.target.value)}
              />
              {newErrors.outcomeStatement && (
                <p className="text-error text-sm mt-1">{newErrors.outcomeStatement}</p>
              )}
            </div>
            {addFailure && (
              <p role="alert" className="text-error text-sm">
                {addFailure}
              </p>
            )}
            <button type="submit" className="btn btn-sm" disabled={adding}>
              {adding && <span className="loading loading-spinner loading-xs"></span>}
              Add milestone
            </button>
          </form>
        )}
      </section>

      {done ? (
        <section aria-labelledby="completed-heading" className="space-y-2">
          <h2 id="completed-heading" className="text-xl font-bold">
            Completed
          </h2>
          <p className="text-sm opacity-70">{when(subquest.completedAt)}</p>
          <PlainText label="Evidence" value={subquest.completionEvidence} />
          <PlainText label="Notes" value={subquest.completionNotes} />
          {decision && (
            <div className="rounded-box bg-base-200 p-4 space-y-1">
              <p className="font-medium">
                Completed with {decision.pendingMilestoneIds.length} milestone
                {decision.pendingMilestoneIds.length === 1 ? "" : "s"} still pending.
              </p>
              <PlainText label="Explanation" value={decision.explanation} />
            </div>
          )}
        </section>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            completeSubquest();
          }}
          aria-label="Complete subquest"
          className="space-y-2 rounded-box border border-base-300 p-4"
        >
          <h2 className="text-xl font-bold">Complete this subquest</h2>
          <p className="text-sm opacity-70">
            Completing the milestones does not complete the subquest. Do it here when it is done.
          </p>
          <div>
            <label className="font-medium" htmlFor="subquest-evidence">
              Evidence (optional)
            </label>
            <textarea
              id="subquest-evidence"
              className="textarea textarea-bordered w-full"
              rows={2}
              maxLength={LIMITS.text}
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
            />
          </div>
          <div>
            <label className="font-medium" htmlFor="subquest-notes">
              Notes (optional)
            </label>
            <textarea
              id="subquest-notes"
              className="textarea textarea-bordered w-full"
              rows={2}
              maxLength={LIMITS.text}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          {completeFailure && (
            <p role="alert" className="text-error text-sm">
              {completeFailure}
            </p>
          )}
          <button type="submit" className="btn btn-primary" disabled={completing}>
            {completing && <span className="loading loading-spinner loading-xs"></span>}
            Complete subquest
          </button>
        </form>
      )}

      <ConfirmDialog
        open={confirmPending !== null}
        title="Some milestones are not complete"
        confirmLabel="Complete anyway"
        busy={completing}
        onConfirm={confirmAnyway}
        onCancel={() => {
          if (!completing) setConfirmPending(null);
        }}
      >
        <p>They will stay pending. Why are you completing this subquest now?</p>
        <ul className="list-disc pl-5">
          {(confirmPending ?? []).map((milestone) => (
            <li key={milestone.id} className="break-words">
              {milestone.title}
            </li>
          ))}
        </ul>
        <label className="font-medium" htmlFor="completion-explanation">
          Explanation
        </label>
        <textarea
          id="completion-explanation"
          aria-required="true"
          aria-invalid={explanationError ? true : undefined}
          aria-describedby={explanationError ? "completion-explanation-error" : undefined}
          className="textarea textarea-bordered w-full"
          rows={3}
          value={explanation}
          onChange={(e) => {
            setExplanation(e.target.value);
            setExplanationError(null);
          }}
        />
        {explanationError && (
          <p id="completion-explanation-error" role="alert" className="text-error text-sm">
            {explanationError}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
};

export default SubquestView;
