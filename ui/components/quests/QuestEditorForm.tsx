"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import config from "@/config";
import { callApi } from "@/libs/quests/client";
import {
  createQuestSchema,
  fieldErrorsOf,
  LIMITS,
  saveQuestSchema,
  type ErrorResponse,
  type Quest,
  type Skill,
  type Stage,
} from "@/libs/quests/schema";
import ConfirmDialog from "./ConfirmDialog";
import {
  blankDraft,
  blankStage,
  buildRequest,
  draftFrom,
  errorsByInput,
  FieldErrors,
  ids,
  moveStage,
  newKey,
  remaining,
  type QuestDraft,
  type StageDraft,
} from "./draft";

type Banner =
  | { kind: "stale" | "referenced" | "signin" | "network" | "server" | "notfound" }
  | { kind: "invalid"; message: string };

type Initial = { quest: Quest; stages: Stage[] } | null;

const label = (stage: StageDraft, index: number) => stage.name.trim() || `stage ${index + 1}`;

// A saved stage with recorded work can only be archived; one without can be
// deleted; one that was never saved is just removed.
const removalVerb = (stage: StageDraft) =>
  !stage.id ? "Remove stage" : stage.referenced ? "Archive stage" : "Delete stage";

// The one form behind "New quest" and the editor. All state is in React, and no
// error path replaces this component, so a failed save never loses input.
const QuestEditorForm = ({ initial }: { initial: Initial }) => {
  const router = useRouter();
  const editing = initial ? draftFrom(initial.quest, initial.stages) : null;

  const [questId, setQuestId] = useState(initial?.quest.id ?? null);
  const [draft, setDraft] = useState<QuestDraft>(() => editing?.draft ?? blankDraft());
  const [revision, setRevision] = useState<number | undefined>(editing?.revision);
  const [archived, setArchived] = useState<Stage[]>(editing?.archived ?? []);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<Banner | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [confirming, setConfirming] = useState<{ key: string; kind: "archive" | "delete" } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [focusId, setFocusId] = useState<string | null>(null);

  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillsStatus, setSkillsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [newSkill, setNewSkill] = useState<Record<string, string>>({});
  const [skillError, setSkillError] = useState<Record<string, string>>({});

  const formRef = useRef<HTMLFormElement>(null);

  const loadSkills = async () => {
    setSkillsStatus("loading");
    const result = await callApi<Skill[]>("/api/skills");
    if (result.ok) {
      setSkills(result.data);
      setSkillsStatus("ready");
    } else {
      setSkillsStatus("error");
    }
  };

  useEffect(() => {
    loadSkills();
  }, []);

  // Moves focus once the element it names has been rendered.
  useEffect(() => {
    if (!focusId) return;
    document.getElementById(focusId)?.focus();
    setFocusId(null);
  }, [focusId, draft]);

  // After a failed save, focus the first invalid field in page order.
  useEffect(() => {
    if (!attempts) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (first ?? document.getElementById("form-error"))?.focus();
  }, [attempts]);

  const clearError = (id: string) =>
    setErrors((current) => {
      if (!(id in current)) return current;
      const rest = { ...current };
      delete rest[id];
      return rest;
    });

  const setQuestField = (field: "title" | "purpose" | "audience" | "deadline", value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    clearError(ids[field]);
  };

  const updateStage = (key: string, patch: Partial<StageDraft>) =>
    setDraft((d) => ({
      ...d,
      stages: d.stages.map((stage) => (stage.key === key ? { ...stage, ...patch } : stage)),
    }));

  const onPath = remaining(draft).length;

  const addStage = () => {
    const stage = blankStage();
    setDraft((d) => ({ ...d, stages: [...d.stages, stage] }));
    clearError(ids.stages);
    setFocusId(ids.stage(stage.key, "name"));
    setAnnouncement(`Stage ${draft.stages.length + 1} added`);
  };

  const move = (stage: StageDraft, by: -1 | 1) => {
    const from = draft.stages.findIndex((s) => s.key === stage.key);
    const to = from + by;
    setDraft((d) => ({ ...d, stages: moveStage(d.stages, stage.key, by) }));
    // Keep focus on the control just used; at an end, on the other one.
    const atEnd = to === 0 || to === draft.stages.length - 1;
    const same = by === -1 ? "up" : "down";
    const other = by === -1 ? "down" : "up";
    setFocusId(`move-${atEnd ? other : same}-${stage.key}`);
    setAnnouncement(`${label(stage, from)} moved to position ${to + 1} of ${draft.stages.length}`);
  };

  const requestRemoval = (stage: StageDraft, index: number) => {
    if (!stage.id) {
      // Never saved: nothing to keep.
      setDraft((d) => ({ ...d, stages: d.stages.filter((s) => s.key !== stage.key) }));
      setAnnouncement(`${label(stage, index)} removed`);
      return;
    }
    setConfirming({ key: stage.key, kind: stage.referenced ? "archive" : "delete" });
  };

  const confirmRemoval = () => {
    if (!confirming) return;
    updateStage(confirming.key, { pending: confirming.kind });
    setConfirming(null);
  };

  const toggleSkill = (stage: StageDraft, skillId: string) =>
    updateStage(stage.key, {
      skillIds: stage.skillIds.includes(skillId)
        ? stage.skillIds.filter((id) => id !== skillId)
        : [...stage.skillIds, skillId],
    });

  const addSkill = async (stage: StageDraft) => {
    const name = (newSkill[stage.key] ?? "").trim();
    if (!name) {
      setSkillError((e) => ({ ...e, [stage.key]: "This field is required." }));
      return;
    }
    setSkillError((e) => ({ ...e, [stage.key]: "" }));

    const result = await callApi<{ skill: Skill }>("/api/skills", { method: "POST", body: { name } });
    if (!result.ok) {
      const message =
        result.status === 400
          ? (result.error?.fieldErrors?.name ?? "That name is not valid.")
          : "Could not add the skill. Try again.";
      setSkillError((e) => ({ ...e, [stage.key]: message }));
      return;
    }

    const { skill } = result.data;
    setSkills((list) => (list.some((s) => s.id === skill.id) ? list : [...list, skill]));
    setDraft((d) => ({
      ...d,
      stages: d.stages.map((s) =>
        s.key === stage.key && !s.skillIds.includes(skill.id)
          ? { ...s, skillIds: [...s.skillIds, skill.id] }
          : s
      ),
    }));
    setNewSkill((n) => ({ ...n, [stage.key]: "" }));
  };

  const adopt = (quest: Quest, stages: Stage[]) => {
    const next = draftFrom(quest, stages);
    setQuestId(quest.id);
    setDraft(next.draft);
    setRevision(next.revision);
    setArchived(next.archived);
    setErrors({});
    setBanner(null);
  };

  const reloadLatest = async () => {
    if (!questId) return;
    const result = await callApi<{ quest: Quest; stages: Stage[] }>(`/api/quests/${questId}`);
    if (result.ok) adopt(result.data.quest, result.data.stages);
    else setBanner({ kind: result.status === 404 ? "notfound" : "server" });
  };

  const archiveInstead = () => {
    setDraft((d) => ({
      ...d,
      stages: d.stages.map((s) => (s.pending === "delete" ? { ...s, pending: "archive" } : s)),
    }));
    setBanner(null);
  };

  const fail = (found: FieldErrors, next: Banner | null) => {
    setErrors(found);
    setBanner(next);
    setAttempts((n) => n + 1);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const built = buildRequest(draft, questId ? revision : undefined);
    const checked = (questId ? saveQuestSchema : createQuestSchema).safeParse(built.body);

    if (!checked.success) {
      fail(errorsByInput(fieldErrorsOf(checked.error), built), null);
      return;
    }

    setSaving(true);
    setErrors({});
    setBanner(null);

    // `built.body` is what the user typed; the server validates it again.
    const result = await callApi<{ quest: Quest; stages?: Stage[] }>(
      questId ? `/api/quests/${questId}` : "/api/quests",
      { method: questId ? "PUT" : "POST", body: built.body }
    );
    setSaving(false);

    if (result.ok) {
      if (!questId) {
        toast.success("Quest created");
        router.replace(`/dashboard/quests/${result.data.quest.id}`);
        return;
      }
      adopt(result.data.quest, result.data.stages ?? []);
      toast.success("Quest saved");
      return;
    }

    const error: ErrorResponse | null = result.error;
    if (result.status === 400 && error?.fieldErrors) {
      fail(errorsByInput(error.fieldErrors, built), null);
    } else if (result.status === 401) {
      fail({}, { kind: "signin" });
    } else if (result.status === 404) {
      fail({}, { kind: "notfound" });
    } else if (result.status === 409 && error?.code === "stale") {
      fail({}, { kind: "stale" });
    } else if (result.status === 409 && error?.code === "referenced") {
      fail({}, { kind: "referenced" });
    } else if (result.status === 400) {
      fail({}, { kind: "invalid", message: error?.error ?? "Check the highlighted fields." });
    } else if (result.status === 0) {
      fail({}, { kind: "network" });
    } else {
      fail({}, { kind: "server" });
    }
  };

  // ----- pieces

  const fieldProps = (id: string) => ({
    id,
    "aria-invalid": id in errors ? (true as const) : undefined,
    "aria-describedby": id in errors ? `${id}-error` : undefined,
  });

  const fieldError = (id: string) =>
    id in errors ? (
      <p id={`${id}-error`} className="text-error text-sm mt-1">
        {errors[id]}
      </p>
    ) : null;

  const text = (
    id: string,
    name: string,
    value: string,
    // eslint-disable-next-line no-unused-vars
    onChange: (text: string) => void,
    opts: { required?: boolean; area?: boolean; type?: string } = {}
  ) => (
    <div>
      <label htmlFor={id} className="block font-medium mb-1">
        {name}
      </label>
      {opts.area ? (
        <textarea
          {...fieldProps(id)}
          aria-required={opts.required ? true : undefined}
          className="textarea textarea-bordered w-full"
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          {...fieldProps(id)}
          type={opts.type ?? "text"}
          aria-required={opts.required ? true : undefined}
          autoComplete="off"
          className="input input-bordered w-full"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {fieldError(id)}
    </div>
  );

  const alert = (message: string, extra?: ReactNode) => (
    <div role="alert" id="form-error" tabIndex={-1} className="alert alert-warning flex-wrap">
      <span>{message}</span>
      {extra}
    </div>
  );

  const bannerView = () => {
    if (!banner) return null;
    const retry = (
      <button type="submit" className="btn btn-sm" disabled={saving}>
        Try again
      </button>
    );
    switch (banner.kind) {
      case "stale":
        return alert(
          "This quest changed somewhere else. Your edits are still here and have not been saved.",
          <button type="button" className="btn btn-sm" onClick={reloadLatest}>
            Reload latest (discards your edits)
          </button>
        );
      case "referenced":
        return alert(
          "This stage has recorded work. Archive it to keep that history.",
          <button type="button" className="btn btn-sm" onClick={archiveInstead}>
            Archive instead
          </button>
        );
      case "signin":
        return alert(
          "You are signed out. Your edits are still here.",
          <a className="link" href={config.auth.loginUrl} target="_blank" rel="noopener noreferrer">
            Sign in (opens in a new tab), then save again
          </a>
        );
      case "network":
        return alert("Could not reach the server. Your edits are still here.", retry);
      case "notfound":
        return alert("This quest no longer exists.");
      case "invalid":
        return alert(banner.message);
      default:
        return alert("Something went wrong. Your edits are still here.", retry);
    }
  };

  const confirmed = confirming ? draft.stages.find((s) => s.key === confirming.key) : null;

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-8">
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {bannerView()}

      <section className="space-y-4" aria-label="Quest details">
        {text(ids.title, "Title", draft.title, (v) => setQuestField("title", v), { required: true })}
        {text(ids.purpose, "Purpose", draft.purpose, (v) => setQuestField("purpose", v), {
          required: true,
          area: true,
        })}
        {text(ids.audience, "Audience (optional)", draft.audience, (v) => setQuestField("audience", v), {
          area: true,
        })}
        {text(ids.deadline, "Deadline (optional)", draft.deadline, (v) => setQuestField("deadline", v), {
          type: "date",
        })}
      </section>

      <section className="space-y-4" aria-labelledby="stages-heading">
        <h2 id="stages-heading" className="text-xl font-bold">
          Stages
        </h2>
        {ids.stages in errors && (
          <p id={`${ids.stages}-error`} className="text-error text-sm" role="alert" tabIndex={-1}>
            {errors[ids.stages]}
          </p>
        )}

        <ol className="space-y-6">
          {draft.stages.map((stage, index) => {
            const name = label(stage, index);
            const headingId = `stage-${stage.key}-heading`;

            if (stage.pending) {
              return (
                <li key={stage.key} className="rounded-box border border-dashed border-base-300 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{name}</strong> will be{" "}
                      {stage.pending === "archive" ? "archived" : "deleted"} when you save.
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Undo ${stage.pending === "archive" ? "archiving" : "deleting"} ${name}`}
                      onClick={() => updateStage(stage.key, { pending: undefined })}
                    >
                      Undo
                    </button>
                  </div>
                </li>
              );
            }

            return (
              <li key={stage.key}>
                <div
                  role="group"
                  aria-labelledby={headingId}
                  className="rounded-box border border-base-300 p-4 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id={headingId} className="font-bold">
                      Stage {index + 1}
                      {stage.name.trim() ? `: ${stage.name.trim()}` : ""}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        id={`move-up-${stage.key}`}
                        className="btn btn-sm"
                        aria-label={`Move up ${name}`}
                        disabled={index === 0}
                        onClick={() => move(stage, -1)}
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        id={`move-down-${stage.key}`}
                        className="btn btn-sm"
                        aria-label={`Move down ${name}`}
                        disabled={index === draft.stages.length - 1}
                        onClick={() => move(stage, 1)}
                      >
                        Move down
                      </button>
                    </div>
                  </div>

                  {text(ids.stage(stage.key, "name"), "Stage name", stage.name, (v) => {
                    updateStage(stage.key, { name: v });
                    clearError(ids.stage(stage.key, "name"));
                  }, { required: true })}
                  {text(ids.stage(stage.key, "purpose"), "Purpose", stage.purpose, (v) => {
                    updateStage(stage.key, { purpose: v });
                    clearError(ids.stage(stage.key, "purpose"));
                  }, { area: true })}
                  {text(ids.stage(stage.key, "capabilities"), "Capabilities", stage.capabilities, (v) => {
                    updateStage(stage.key, { capabilities: v });
                    clearError(ids.stage(stage.key, "capabilities"));
                  }, { area: true })}
                  {text(ids.stage(stage.key, "pilot"), "Suggested pilot", stage.suggestedPilot, (v) => {
                    updateStage(stage.key, { suggestedPilot: v });
                    clearError(ids.stage(stage.key, "pilot"));
                  }, { area: true })}

                  <fieldset className="space-y-2">
                    <legend className="font-medium">Readiness criteria</legend>
                    {stage.criteria.map((criterion, c) => {
                      const id = ids.criterion(criterion.key);
                      return (
                        <div key={criterion.key}>
                          <div className="flex gap-2">
                            <input
                              {...fieldProps(id)}
                              type="text"
                              aria-label={`Criterion ${c + 1} of ${name}`}
                              aria-required="true"
                              autoComplete="off"
                              className="input input-bordered grow min-w-0"
                              value={criterion.text}
                              onChange={(e) => {
                                updateStage(stage.key, {
                                  criteria: stage.criteria.map((x) =>
                                    x.key === criterion.key ? { ...x, text: e.target.value } : x
                                  ),
                                });
                                clearError(id);
                              }}
                            />
                            <button
                              type="button"
                              className="btn btn-sm self-center"
                              aria-label={`Remove criterion ${c + 1} of ${name}`}
                              onClick={() =>
                                updateStage(stage.key, {
                                  criteria: stage.criteria.filter((x) => x.key !== criterion.key),
                                })
                              }
                            >
                              Remove
                            </button>
                          </div>
                          {fieldError(id)}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Add criterion to ${name}`}
                      disabled={stage.criteria.length >= LIMITS.criteria}
                      onClick={() => {
                        const criterion = { key: newKey(), text: "" };
                        updateStage(stage.key, { criteria: [...stage.criteria, criterion] });
                        setFocusId(ids.criterion(criterion.key));
                      }}
                    >
                      Add criterion
                    </button>
                    {stage.criteria.length >= LIMITS.criteria && (
                      <span className="text-sm opacity-70 ml-2">
                        Use {LIMITS.criteria} criteria or fewer.
                      </span>
                    )}
                  </fieldset>

                  <fieldset className="space-y-2">
                    <legend className="font-medium">Skills</legend>
                    {skillsStatus === "loading" && <p className="text-sm opacity-70">Loading skills…</p>}
                    {skillsStatus === "error" && (
                      <p className="text-sm">
                        Could not load your skills.{" "}
                        <button type="button" className="link" onClick={loadSkills}>
                          Retry
                        </button>
                      </p>
                    )}
                    {skillsStatus === "ready" && skills.length === 0 && (
                      <p className="text-sm opacity-70">No skills yet. Add one below.</p>
                    )}
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {skills.map((skill) => (
                        <label key={skill.id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            className="checkbox checkbox-sm"
                            checked={stage.skillIds.includes(skill.id)}
                            onChange={() => toggleSkill(stage, skill.id)}
                          />
                          {skill.name}
                        </label>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        aria-label={`New skill for ${name}`}
                        aria-invalid={skillError[stage.key] ? true : undefined}
                        aria-describedby={skillError[stage.key] ? `skill-${stage.key}-error` : undefined}
                        autoComplete="off"
                        className="input input-bordered grow min-w-0"
                        value={newSkill[stage.key] ?? ""}
                        onChange={(e) => setNewSkill((n) => ({ ...n, [stage.key]: e.target.value }))}
                        onKeyDown={(e) => {
                          // Enter adds the skill; it must not save the quest.
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addSkill(stage);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm self-center"
                        aria-label={`Add skill to ${name}`}
                        onClick={() => addSkill(stage)}
                      >
                        Add skill
                      </button>
                    </div>
                    {skillError[stage.key] && (
                      <p id={`skill-${stage.key}-error`} className="text-error text-sm">
                        {skillError[stage.key]}
                      </p>
                    )}
                  </fieldset>

                  {questId && stage.id && (
                    <Link
                      className="link block"
                      href={`/dashboard/quests/${questId}/stages/${stage.id}`}
                    >
                      Subquests in {name}
                    </Link>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      aria-label={`${removalVerb(stage)} ${name}`}
                      disabled={onPath <= 1}
                      onClick={() => requestRemoval(stage, index)}
                    >
                      {removalVerb(stage)}
                    </button>
                    {onPath <= 1 && (
                      <span className="text-sm opacity-70">A quest keeps at least one stage.</span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        <button
          type="button"
          className="btn"
          disabled={onPath >= LIMITS.stages}
          onClick={addStage}
        >
          Add stage
        </button>
        {onPath >= LIMITS.stages && (
          <span className="text-sm opacity-70 ml-2">Use {LIMITS.stages} stages or fewer.</span>
        )}
      </section>

      {archived.length > 0 && (
        <section className="space-y-2" aria-labelledby="archived-heading">
          <h2 id="archived-heading" className="text-xl font-bold">
            Archived stages
          </h2>
          <ul className="space-y-2">
            {archived.map((stage) => (
              <li key={stage.id} className="rounded-box bg-base-200 px-4 py-3">
                <span className="font-medium">{stage.name}</span>{" "}
                <span className="badge badge-neutral">Archived</span>
                {stage.purpose && <p className="text-sm opacity-70 mt-1">{stage.purpose}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <button type="submit" className="btn btn-primary" disabled={saving}>
        {saving && <span className="loading loading-spinner loading-xs"></span>}
        Save quest
      </button>

      <ConfirmDialog
        open={!!confirming}
        title={confirming?.kind === "archive" ? "Archive stage" : "Delete stage"}
        confirmLabel={confirming?.kind === "archive" ? "Archive stage" : "Delete stage"}
        onConfirm={confirmRemoval}
        onCancel={() => setConfirming(null)}
      >
        {confirming?.kind === "archive" ? (
          <p>This stage has recorded work. Archive it to keep that history.</p>
        ) : (
          <p>
            Delete {confirmed ? <strong>{confirmed.name.trim() || "this stage"}</strong> : "this stage"}? Its
            criteria and skill links go with it.
          </p>
        )}
        <p className="text-sm opacity-70">This is applied when you save the quest.</p>
      </ConfirmDialog>
    </form>
  );
};

export default QuestEditorForm;
