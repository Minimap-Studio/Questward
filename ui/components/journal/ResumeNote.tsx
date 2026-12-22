"use client";

// The resume note of one project (B012): where to pick the work up again. One
// component for every place it shows (the project's page now, the Focus screen when it
// is built). States: loading, error with retry, empty, viewing, editing, saving, and a
// conflict when the note changed since it was opened.
//
// Requests use callApi, not libs/api.ts: that client redirects on 401 and toasts every
// error, which would throw away what the user typed. Every outcome comes back as a
// value, so no failure unmounts the form. A failed save keeps the typed note.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { signInPath } from "@/libs/auth/safe-next";
import type { HistoryError } from "@/libs/journal/api";
import { RESUME_NOTE_MAX, type ResumePoint } from "@/libs/journal/resume";
import { callApi } from "@/libs/quests/client";

type Load = "loading" | "error" | "ready";

const asError = (error: unknown) => (error ?? null) as HistoryError | null;

export default function ResumeNote({
  subquestId,
  initial,
  signInReturn = "/dashboard",
}: {
  subquestId: string;
  /** What the page already loaded, so there is no flash of loading. */
  initial?: ResumePoint;
  signInReturn?: string;
}) {
  const url = `/api/subquests/${subquestId}/resume-note`;
  const [load, setLoad] = useState<Load>(initial ? "ready" : "loading");
  const [signedOut, setSignedOut] = useState(false);
  const [point, setPoint] = useState<ResumePoint | null>(initial ?? null);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);

  const fetchPoint = useCallback(async () => {
    const result = await callApi<ResumePoint>(url);
    if (result.status === 401) setSignedOut(true);
    if (result.ok && result.data) {
      setSignedOut(false);
      setPoint(result.data);
      return result.data;
    }
    return null;
  }, [url]);

  const start = useCallback(async () => {
    setLoad("loading");
    setLoad((await fetchPoint()) ? "ready" : "error");
  }, [fetchPoint]);

  useEffect(() => {
    if (!initial) void start();
    // Only on mount: `initial` is a starting value, not something to follow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openEditor() {
    setDraft(point?.note ?? "");
    setError(null);
    setConflict(false);
    setEditing(true);
  }

  function closeEditor() {
    setEditing(false);
    setError(null);
    setConflict(false);
  }

  // Sends the change. Anything that fails leaves the draft where it is.
  async function send(note: string | null) {
    if (saving || !point) return;
    setSaving(true);
    setError(null);
    const result = await callApi<ResumePoint>(url, {
      method: "PUT",
      body: { note, expectedVersion: point.version },
    });
    setSaving(false);

    if (result.ok && result.data) {
      setPoint(result.data);
      setConflict(false);
      setEditing(false);
      return;
    }

    const body = asError(result.error);
    if (result.status === 409) {
      setConflict(true);
      setError(body?.error ?? "The resume note changed since you opened it.");
    } else if (result.status === 401) {
      setError("You are signed out. Your note is still here. Sign in again in a new tab, then save.");
      setSignedOut(true);
    } else if (result.status === 404) {
      setError("This project was not found. Your note is still here.");
    } else if (result.status === 400) {
      setError(body?.fieldErrors?.note ?? "Write a note, or use Clear.");
    } else {
      setError("Could not save. Your note is still here. Try again.");
    }
  }

  async function reloadCurrent() {
    if (reloading) return;
    setReloading(true);
    // Takes the latest version so the next save can go through. The draft stays.
    const latest = await fetchPoint();
    setReloading(false);
    if (latest) {
      setConflict(false);
      setError("Reloaded. The current note is shown above; your draft is unchanged. Save to replace it.");
    } else {
      setError("Could not reload the current note. Your draft is unchanged. Try again.");
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const note = draft.trim();
    if (!note) {
      setError("Write a note, or use Clear.");
      return;
    }
    void send(note);
  };

  if (load === "loading") {
    return (
      <p role="status" className="opacity-70">
        Loading the resume note…
      </p>
    );
  }

  if (load === "error" || !point) {
    return (
      <div role="alert" className="space-y-2">
        <p>
          {signedOut
            ? "You are signed out. Sign in again to see the resume note."
            : "Could not load the resume note."}
        </p>
        {signedOut ? (
          <Link className="btn btn-sm" href={signInPath(signInReturn)} target="_blank">
            Sign in
          </Link>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => void start()}>
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <section aria-labelledby={`resume-${subquestId}`} className="space-y-2 rounded-box bg-base-200 p-4">
      <h2 id={`resume-${subquestId}`} className="text-lg font-bold">
        Resume note
      </h2>

      {point.note ? (
        <p className="whitespace-pre-wrap break-words">{point.note}</p>
      ) : (
        <p className="opacity-70">No resume note yet</p>
      )}

      {editing ? (
        <form onSubmit={submit} noValidate className="space-y-2" aria-label="Replace the resume note">
          <label htmlFor={`resume-draft-${subquestId}`} className="font-semibold block">
            Where to pick this up
          </label>
          <textarea
            id={`resume-draft-${subquestId}`}
            className="textarea textarea-bordered w-full"
            rows={3}
            maxLength={RESUME_NOTE_MAX * 2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={!!error && !conflict}
            aria-describedby={error ? `resume-error-${subquestId}` : undefined}
          />
          {error && (
            <p id={`resume-error-${subquestId}`} role="alert" className="text-error text-sm">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? "Saving…" : "Replace"}
            </button>
            {conflict && (
              <button type="button" className="btn btn-sm" onClick={() => void reloadCurrent()} disabled={reloading}>
                Reload current note
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={closeEditor} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-sm" onClick={openEditor}>
            Replace
          </button>
          {point.note && (
            <button type="button" className="btn btn-sm" onClick={() => void send(null)} disabled={saving}>
              Clear
            </button>
          )}
        </div>
      )}
      {!editing && error && (
        <p role="alert" className="text-error text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
