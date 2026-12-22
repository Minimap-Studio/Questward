"use client";

// One quest's journal (B012): entries newest first, 20 at a time, with Load more.
// Everything is plain text: React escapes it, whitespace-pre-wrap keeps line breaks.
// Only http and https work links are clickable. Times are stored in UTC and shown in the
// device's time zone, formatted after mount so the server and the first render agree.
import { useCallback, useEffect, useState } from "react";
import type { HistoryError } from "@/libs/journal/api";
import type { HistoryEntry, HistoryPage, ParentLabel } from "@/libs/journal/history";
import { ENTRY_TYPE_LABELS, isWebUrl } from "@/libs/journal/schema";
import { callApi } from "@/libs/quests/client";

type Phase = "loading" | "error" | "ready";

const utcText = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

function When({ iso }: { iso: string }) {
  const [text, setText] = useState(() => utcText(iso));
  useEffect(() => {
    const date = new Date(iso);
    if (!Number.isNaN(date.getTime())) {
      setText(date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    }
  }, [iso]);
  return (
    <time dateTime={iso} className="opacity-70">
      {text}
    </time>
  );
}

// A parent that is gone says so. It never shows what it used to be called.
const Parent = ({ label, parent }: { label: string; parent: ParentLabel | null }) =>
  parent ? (
    <span>
      {label}: {parent.title ?? <span className="italic">missing</span>}
    </span>
  ) : null;

function Note({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <p className="break-words">
      <span className="font-semibold">{label}: </span>
      <span className="whitespace-pre-wrap">{value}</span>
    </p>
  );
}

function Entry({ entry }: { entry: HistoryEntry }) {
  return (
    <li className="rounded-box border border-base-300 p-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="badge">{ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType}</span>
        <When iso={entry.occurredAt} />
        <Parent label="Stage" parent={entry.stage} />
        <Parent label="Project" parent={entry.subquest} />
        <Parent label="Milestone" parent={entry.milestone} />
      </div>
      <p className="whitespace-pre-wrap break-words">{entry.body}</p>
      {entry.workUrl && (
        <p className="break-all">
          {isWebUrl(entry.workUrl) ? (
            <a className="link" href={entry.workUrl} target="_blank" rel="noopener noreferrer">
              {entry.workUrl}
            </a>
          ) : (
            entry.workUrl
          )}
          {entry.workStatus && (
            <span className="badge badge-outline ml-2">
              {entry.workStatus === "draft" ? "Draft" : "Published"}
            </span>
          )}
        </p>
      )}
      <Note label="My contribution" value={entry.contribution} />
      <Note label="Result" value={entry.result} />
      <Note label="Lesson" value={entry.lesson} />
      {/* A replaced resume note is also the entry's body: show it once. */}
      <Note label="Resume note" value={entry.resumeNote === entry.body ? null : entry.resumeNote} />
    </li>
  );
}

export default function JournalHistory({
  questId,
  initial,
}: {
  questId: string;
  /** The first page, when the server could load it. */
  initial: HistoryPage | null;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>(initial?.entries ?? []);
  const [cursor, setCursor] = useState<string | null>(initial?.nextCursor ?? null);
  const [phase, setPhase] = useState<Phase>(initial ? "ready" : "loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [signedOut, setSignedOut] = useState(false);

  // Appends a page, once per entry id: a repeated page or an overlap adds nothing twice.
  const append = (page: HistoryPage, replace: boolean) => {
    setEntries((current) => {
      const seen = new Set(replace ? [] : current.map((e) => e.id));
      const fresh = page.entries.filter((e) => !seen.has(e.id) && seen.add(e.id));
      return replace ? fresh : [...current, ...fresh];
    });
    setCursor(page.nextCursor);
  };

  const fetchPage = useCallback(
    async (after: string | null) => {
      const query = new URLSearchParams({ limit: "20" });
      if (after) query.set("cursor", after);
      const result = await callApi<HistoryPage>(`/api/quests/${questId}/journal?${query}`);
      if (result.status === 401) setSignedOut(true);
      return result.ok && result.data ? result.data : null;
    },
    [questId]
  );

  const loadFirst = useCallback(async () => {
    setPhase("loading");
    const page = await fetchPage(null);
    if (!page) return setPhase("error");
    append(page, true);
    setPhase("ready");
  }, [fetchPage]);

  useEffect(() => {
    if (!initial) void loadFirst();
    // Only on mount: the server gave the first page, or it did not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(false);
    const page = await fetchPage(cursor);
    setLoadingMore(false);
    if (!page) return setMoreError(true);
    append(page, false);
  }

  if (phase === "loading") {
    return (
      <p role="status" className="opacity-70">
        Loading the journal…
      </p>
    );
  }

  // A failed load is not an empty journal.
  if (phase === "error") {
    return (
      <div role="alert" className="space-y-2">
        <p>{signedOut ? "You are signed out. Sign in again to see the journal." : "Could not load the journal."}</p>
        {!signedOut && (
          <button type="button" className="btn btn-sm" onClick={() => void loadFirst()}>
            Retry
          </button>
        )}
      </div>
    );
  }

  if (entries.length === 0) return <p className="opacity-70">No journal entries yet</p>;

  return (
    <div className="space-y-4">
      <ul className="space-y-4">
        {entries.map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
      </ul>
      {moreError && (
        <p role="alert" className="text-error">
          Could not load more entries.
        </p>
      )}
      {cursor ? (
        <button type="button" className="btn" onClick={() => void loadMore()} disabled={loadingMore}>
          {loadingMore ? "Loading…" : moreError ? "Retry" : "Load more"}
        </button>
      ) : (
        <p className="text-sm opacity-70">That is every entry.</p>
      )}
    </div>
  );
}

export type { HistoryError };
