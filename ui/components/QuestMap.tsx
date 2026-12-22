"use client";

// The progression map: a quest's stages in saved order, as a connected path or
// as an ordered list, with one shared details panel. Read-only. Selecting a stage
// or switching views is local state; the only request is "Try again".
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { callApi } from "@/libs/quests/client";
import type { MapStage, QuestMap as QuestMapData, StageStatus } from "@/libs/quests/map";

const STATUS_LABEL: Record<StageStatus, string> = {
  later: "Later",
  available: "Available to try",
  current: "Current",
  completed: "Completed",
};

const NOT_ADDED = "Not added yet";
const NO_EVIDENCE = "No evidence linked yet";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";

type View = "path" | "list";

// Only web addresses become links. Anything else (javascript:, data:, a bare
// word) is shown as text.
const isWebUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const initialSelection = (map: QuestMapData | null) =>
  map?.stages.find((stage) => stage.status === "current")?.id ?? map?.stages[0]?.id ?? null;

// The completion date in UTC, so every viewer reads the same day.
const dayOf = (iso: string) => iso.slice(0, 10);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <h3 className="font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function Text({ value }: { value: string | null }) {
  // A plain text node: user text is never parsed as HTML.
  return value ? (
    <p className="whitespace-pre-wrap break-words">{value}</p>
  ) : (
    <p className="opacity-70">{NOT_ADDED}</p>
  );
}

function TextList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="opacity-70">{empty}</p>;
  return (
    <ul className="list-disc space-y-1 pl-5">
      {items.map((item, index) => (
        <li key={index} className="whitespace-pre-wrap break-words">
          {item}
        </li>
      ))}
    </ul>
  );
}

// The one details panel, used by both views.
function StageDetails({ stage }: { stage: MapStage }) {
  return (
    <section
      aria-labelledby={`stage-${stage.id}-name`}
      className="space-y-4 rounded-box bg-base-200 p-4"
    >
      <h2 id={`stage-${stage.id}-name`} className="text-xl font-bold break-words">
        {stage.name}
      </h2>
      {stage.completedAt && (
        <p>
          Completed on <time dateTime={stage.completedAt}>{dayOf(stage.completedAt)}</time>
        </p>
      )}
      <Section title="Purpose">
        <Text value={stage.purpose} />
      </Section>
      <Section title="Capabilities">
        <Text value={stage.capabilities} />
      </Section>
      <Section title="Suggested pilot">
        <Text value={stage.suggestedPilot} />
      </Section>
      <Section title="Readiness criteria">
        <TextList items={stage.readinessCriteria} empty={NOT_ADDED} />
      </Section>
      <Section title="Evidence">
        {stage.evidence.length === 0 ? (
          <p className="opacity-70">{NO_EVIDENCE}</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5">
            {stage.evidence.map((item) => (
              <li key={item.id} className="break-words">
                {item.url && isWebUrl(item.url) ? (
                  <a
                    className="link"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {item.label}
                  </a>
                ) : (
                  <>
                    <span>{item.label}</span>
                    {item.url && <span className="block text-sm opacity-70">{item.url}</span>}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Remaining questions">
        <TextList items={stage.remainingQuestions} empty={NOT_ADDED} />
      </Section>
    </section>
  );
}

function StageButton({
  stage,
  selected,
  onSelect,
}: {
  stage: MapStage;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`flex w-full flex-col items-start gap-1 rounded-box px-4 py-3 text-left hover:bg-base-300 ${FOCUS} ${
        selected ? "bg-base-300 ring-2 ring-primary" : "bg-base-200"
      }`}
    >
      <span className="font-medium break-words">{stage.name}</span>
      <span className="text-sm">{STATUS_LABEL[stage.status]}</span>
    </button>
  );
}

const QuestMap = ({ questId, initial }: { questId: string; initial: QuestMapData | null }) => {
  const [map, setMap] = useState<QuestMapData | null>(initial);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelection(initial));
  const [view, setView] = useState<View>("path");
  const [loading, setLoading] = useState(false);

  const retry = async () => {
    setLoading(true);
    const result = await callApi<QuestMapData>(`/api/quests/${questId}/map`);
    setLoading(false);
    if (result.ok && result.data) {
      setMap(result.data);
      setSelectedId(initialSelection(result.data));
    }
  };

  if (!map) {
    return (
      <div className="space-y-4">
        {loading ? (
          <p role="status" className="opacity-70">
            Loading the map…
          </p>
        ) : (
          <div role="alert" className="alert alert-warning flex-wrap">
            <span>Couldn&apos;t load this map.</span>
            <button type="button" className={`btn btn-sm ${FOCUS}`} onClick={retry}>
              Try again
            </button>
          </div>
        )}
      </div>
    );
  }

  const editorHref = `/dashboard/quests/${map.questId}`;

  if (map.stages.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl md:text-4xl font-extrabold break-words">{map.title}</h1>
        <p>This quest has no stages yet.</p>
        <Link className="btn btn-primary" href={editorHref}>
          Add stages in the editor
        </Link>
      </div>
    );
  }

  const selected = map.stages.find((stage) => stage.id === selectedId) ?? map.stages[0];

  const stageButton = (stage: MapStage) => (
    <StageButton
      stage={stage}
      selected={stage.id === selected.id}
      onSelect={() => setSelectedId(stage.id)}
    />
  );

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl md:text-4xl font-extrabold break-words">{map.title}</h1>
        <Link className="link" href={editorHref}>
          Edit this quest
        </Link>
      </div>

      <div
        role="group"
        aria-label="View"
        className="grid max-w-xs grid-cols-2 rounded-xl bg-base-200 p-1"
      >
        {(["path", "list"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={view === option}
            onClick={() => setView(option)}
            className={`rounded-lg py-2 text-sm font-medium ${FOCUS} ${
              view === option ? "bg-base-100 shadow" : "text-base-content/75"
            }`}
          >
            {option === "path" ? "Path" : "List"}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:items-start">
        {view === "path" ? (
          <ul className="steps steps-vertical" aria-label="Path">
            {map.stages.map((stage) => (
              <li
                key={stage.id}
                className={`step ${
                  stage.status === "current" || stage.status === "completed" ? "step-primary" : ""
                }`}
              >
                {stageButton(stage)}
              </li>
            ))}
          </ul>
        ) : (
          <ol className="space-y-2" aria-label="Stages">
            {map.stages.map((stage) => (
              <li key={stage.id}>{stageButton(stage)}</li>
            ))}
          </ol>
        )}

        <StageDetails stage={selected} />
      </div>
    </div>
  );
};

export default QuestMap;
