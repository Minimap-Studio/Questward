import { ENTRY_TYPE_LABELS, isWebUrl, selfReportLabel, type JournalEntry } from "@/libs/journal/schema";

const NOTES: [keyof JournalEntry, string][] = [
  ["contribution", "My contribution"],
  ["result", "Result"],
  ["lesson", "Lesson"],
  ["resumeNote", "Resume note"],
];

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

// Plain list. Every value is rendered as text, so markup the user typed shows as
// typed. Links open in a new tab and are never fetched or previewed.
export default function JournalEntryList({
  entries,
  questTitles,
}: {
  entries: JournalEntry[];
  questTitles: Record<string, string>;
}) {
  if (entries.length === 0) {
    return <p className="opacity-70">No entries yet. Save your first one above.</p>;
  }

  return (
    <ul className="space-y-4">
      {entries.map((entry) => (
        <li key={entry.id} className="rounded-box border border-base-300 p-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="badge">{ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType}</span>
            {entry.practiceKind ? (
              <span className="badge badge-outline">
                {entry.practiceKind === "minimum" ? "Minimum version" : "Full session"}
                {entry.actualMinutes ? `, ${entry.actualMinutes} minutes` : ""}
              </span>
            ) : null}
            <time dateTime={entry.occurredAt} className="opacity-70">
              {when(entry.occurredAt)}
            </time>
            <span className="opacity-70">{questTitles[entry.questId]}</span>
          </div>
          <p className="whitespace-pre-wrap break-words">{entry.body}</p>
          {entry.workUrl ? (
            <p className="break-all">
              {isWebUrl(entry.workUrl) ? (
                <a
                  className="link"
                  href={entry.workUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {entry.workUrl}
                </a>
              ) : (
                entry.workUrl
              )}
              {entry.workStatus ? (
                <span className="badge badge-outline ml-2">
                  {entry.workStatus === "draft" ? "Draft" : "Published"}
                </span>
              ) : null}
            </p>
          ) : null}
          {NOTES.map(([key, label]) =>
            entry[key] ? (
              <p key={key} className="break-words">
                <span className="font-medium">{label}: </span>
                <span className="whitespace-pre-wrap">{entry[key] as string}</span>
              </p>
            ) : null
          )}
          <p className="text-sm opacity-70">{selfReportLabel(entry)}</p>
        </li>
      ))}
    </ul>
  );
}
