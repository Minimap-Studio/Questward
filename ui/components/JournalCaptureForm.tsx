"use client";

// Quick journal capture. Everything the user types lives in React state only: it
// is never written to web storage, cookies, the URL, logs or analytics. It is
// cleared when the user signs out (in any tab) or a different user signs in.
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import config from "@/config";
import { createClient } from "@/libs/supabase/client";
import {
  ENTRY_TYPE_LABELS,
  MANUAL_ENTRY_TYPES,
  LIMITS,
  toOffsetIso,
  type JournalErrorResponse,
} from "@/libs/journal/schema";

export type CaptureQuest = {
  id: string;
  title: string;
  stages: { id: string; title: string }[];
  subquests: { id: string; stageId: string; title: string }[];
  milestones: { id: string; subquestId: string; title: string }[];
};

export type CapturePreselection = {
  questId?: string;
  stageId?: string;
  subquestId?: string;
  milestoneId?: string;
};

type Values = {
  questId: string;
  entryType: string;
  occurredAt: string;
  body: string;
  stageId: string;
  subquestId: string;
  milestoneId: string;
  workUrl: string;
  workStatus: string;
  contribution: string;
  result: string;
  lesson: string;
  resumeNote: string;
};
type Field = keyof Values;

// The order fields appear in, which is where focus goes first on an error.
const FIELD_ORDER: Field[] = [
  "questId",
  "entryType",
  "occurredAt",
  "body",
  "stageId",
  "subquestId",
  "milestoneId",
  "workUrl",
  "workStatus",
  "contribution",
  "result",
  "lesson",
  "resumeNote",
];

type Notice = "retry" | "signedOut" | "other" | null;

const EMPTY: Values = {
  questId: "",
  entryType: "",
  occurredAt: "",
  body: "",
  stageId: "",
  subquestId: "",
  milestoneId: "",
  workUrl: "",
  workStatus: "",
  contribution: "",
  result: "",
  lesson: "",
  resumeNote: "",
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Now, in the browser's time zone, as a datetime-local value. */
function localNow() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function preselected(quests: CaptureQuest[], pre?: CapturePreselection): Values {
  const quest = quests.find((q) => q.id === pre?.questId);
  if (!quest) return { ...EMPTY };
  const stageId = quest.stages.some((s) => s.id === pre?.stageId) ? pre!.stageId! : "";
  const subquestId = quest.subquests.some((s) => s.id === pre?.subquestId)
    ? pre!.subquestId!
    : "";
  const milestoneId = quest.milestones.some((m) => m.id === pre?.milestoneId)
    ? pre!.milestoneId!
    : "";
  return { ...EMPTY, questId: quest.id, stageId, subquestId, milestoneId };
}

export default function JournalCaptureForm({
  quests,
  preselection,
}: {
  quests: CaptureQuest[];
  preselection?: CapturePreselection;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Values>(() => preselected(quests, preselection));
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [noticeText, setNoticeText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [focusField, setFocusField] = useState<Field | null>(null);

  // The request id lives in memory only. It is created at the first submit and
  // kept for an unchanged retry; any edit after an attempt discards it.
  const requestId = useRef<string | null>(null);
  const attempted = useRef(false);
  const inFlight = useRef(false);
  // Bumped when state is wiped, so a response that arrives later is ignored.
  const generation = useRef(0);
  const quest = quests.find((q) => q.id === values.questId);

  const setNow = useCallback(
    () => setValues((v) => ({ ...v, occurredAt: v.occurredAt || localNow() })),
    []
  );

  const questsRef = useRef(quests);
  questsRef.current = quests;
  const preRef = useRef(preselection);
  preRef.current = preselection;

  // Clear everything on sign-out (this tab or another) or a change of user.
  useEffect(() => {
    const supabase = createClient();
    let knownUser: string | null = null;

    const wipe = () => {
      generation.current += 1;
      requestId.current = null;
      attempted.current = false;
      inFlight.current = false;
      setValues({ ...EMPTY });
      setErrors({});
      setNotice(null);
      setNoticeText("");
      setSubmitting(false);
      setFocusField(null);
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const id = session?.user?.id ?? null;
      if (event === "SIGNED_OUT") {
        knownUser = null;
        wipe();
      } else if (id) {
        if (knownUser && knownUser !== id) wipe();
        knownUser = id;
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // "When" is set after mount, not during render, so server and browser markup
  // agree. It also gets its time back after a wipe.
  useEffect(() => {
    if (!values.occurredAt) setNow();
  }, [values.occurredAt, setNow]);

  useEffect(() => {
    if (!focusField) return;
    document.getElementById(`journal-${focusField}`)?.focus();
    setFocusField(null);
  }, [focusField]);

  if (quests.length === 0) {
    return (
      <div className="rounded-box border border-base-300 p-4 space-y-3">
        <p>Create a quest first, then you can record what you did.</p>
        <Link className="btn btn-primary" href="/dashboard/quests">
          Create a quest first
        </Link>
      </div>
    );
  }

  const subquestOptions = (quest?.subquests ?? []).filter(
    (s) => !values.stageId || s.stageId === values.stageId
  );
  const milestoneOptions = (quest?.milestones ?? []).filter((m) =>
    values.subquestId
      ? m.subquestId === values.subquestId
      : subquestOptions.some((s) => s.id === m.subquestId)
  );

  function edit(name: Field, value: string) {
    // Retrying unchanged input keeps its id; any edit after an attempt gets a new one.
    if (attempted.current) {
      attempted.current = false;
      requestId.current = null;
    }
    setErrors((e) => {
      if (!e[name]) return e;
      const rest = { ...e };
      delete rest[name];
      return rest;
    });
    setValues((v) => {
      const next = { ...v, [name]: value };
      if (name === "questId") {
        next.stageId = "";
        next.subquestId = "";
        next.milestoneId = "";
      } else if (name === "stageId" || name === "subquestId") {
        const q = quests.find((x) => x.id === next.questId);
        const subs = (q?.subquests ?? []).filter(
          (s) => !next.stageId || s.stageId === next.stageId
        );
        if (next.subquestId && !subs.some((s) => s.id === next.subquestId)) {
          next.subquestId = "";
        }
        const ms = (q?.milestones ?? []).filter((m) =>
          next.subquestId ? m.subquestId === next.subquestId : subs.some((s) => s.id === m.subquestId)
        );
        if (next.milestoneId && !ms.some((m) => m.id === next.milestoneId)) {
          next.milestoneId = "";
        }
      }
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    attempted.current = true;
    requestId.current ??= crypto.randomUUID();

    const mine = generation.current;
    const clientRequestId = requestId.current;
    setSubmitting(true);
    setNotice(null);
    setErrors({});

    const retryable = () => {
      setNotice("retry");
      setNoticeText("We could not save your entry. Your input is still here. Try again.");
    };

    try {
      const res = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientRequestId,
          questId: values.questId,
          entryType: values.entryType,
          occurredAt: values.occurredAt ? toOffsetIso(values.occurredAt) : "",
          body: values.body,
          stageId: values.stageId,
          subquestId: values.subquestId,
          milestoneId: values.milestoneId,
          workUrl: values.workUrl,
          workStatus: values.workStatus,
          contribution: values.contribution,
          result: values.result,
          lesson: values.lesson,
          resumeNote: values.resumeNote,
        }),
      });
      if (mine !== generation.current) return;

      if (res.status === 200 || res.status === 201) {
        requestId.current = null;
        attempted.current = false;
        setValues({ ...preselected(questsRef.current, preRef.current), occurredAt: localNow() });
        toast.success("Entry saved");
        router.refresh();
        return;
      }

      let body: JournalErrorResponse | null = null;
      try {
        body = (await res.json()) as JournalErrorResponse;
      } catch {
        body = null;
      }
      if (mine !== generation.current) return;

      if (res.status === 400 && body?.fields) {
        const next: Partial<Record<Field, string>> = {};
        let other = "";
        for (const [key, message] of Object.entries(body.fields)) {
          if ((FIELD_ORDER as string[]).includes(key)) next[key as Field] = message;
          else other = message;
        }
        setErrors(next);
        const first = FIELD_ORDER.find((f) => next[f]);
        if (first) setFocusField(first);
        if (other || !first) {
          setNotice("other");
          setNoticeText(other || "Check the highlighted fields.");
        }
      } else if (res.status === 401) {
        setNotice("signedOut");
      } else if (res.status === 404 || res.status === 400) {
        setNotice("other");
        setNoticeText(
          body?.error || "We could not find what you chose. Check your choices and try again."
        );
      } else {
        retryable();
      }
    } catch {
      if (mine === generation.current) retryable();
    } finally {
      if (mine === generation.current) {
        inFlight.current = false;
        setSubmitting(false);
      }
    }
  }

  const describe = (name: Field, extra?: string) => {
    const ids = [errors[name] ? `journal-${name}-error` : "", extra ?? ""].filter(Boolean);
    return {
      "aria-invalid": errors[name] ? true : undefined,
      "aria-describedby": ids.length ? ids.join(" ") : undefined,
    };
  };
  const error = (name: Field) =>
    errors[name] ? (
      <p id={`journal-${name}-error`} className="text-error text-sm mt-1">
        {errors[name]}
      </p>
    ) : null;

  const text = (
    name: Field,
    label: string,
    max: number,
    rows = 2,
    required = false
  ) => (
    <div>
      <label className="font-medium" htmlFor={`journal-${name}`}>
        {label}
      </label>
      <textarea
        id={`journal-${name}`}
        className="textarea textarea-bordered w-full"
        rows={rows}
        aria-required={required || undefined}
        value={values[name]}
        onChange={(e) => edit(name, e.target.value)}
        {...describe(name)}
      />
      <p className="text-xs opacity-60">{max} characters at most.</p>
      {error(name)}
    </div>
  );

  return (
    <form
      onSubmit={submit}
      noValidate
      autoComplete="off"
      className="space-y-4 rounded-box border border-base-300 p-4"
    >
      <div>
        <label className="font-medium" htmlFor="journal-questId">
          Quest
        </label>
        <select
          id="journal-questId"
          className="select select-bordered w-full"
          aria-required="true"
          value={values.questId}
          onChange={(e) => edit("questId", e.target.value)}
          {...describe("questId")}
        >
          <option value="">Choose a quest</option>
          {quests.map((q) => (
            <option key={q.id} value={q.id}>
              {q.title}
            </option>
          ))}
        </select>
        {error("questId")}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="font-medium" htmlFor="journal-entryType">
            Type
          </label>
          <select
            id="journal-entryType"
            className="select select-bordered w-full"
            aria-required="true"
            value={values.entryType}
            onChange={(e) => edit("entryType", e.target.value)}
            {...describe("entryType")}
          >
            <option value="">Choose a type</option>
            {MANUAL_ENTRY_TYPES.map((t) => (
              <option key={t} value={t}>
                {ENTRY_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          {error("entryType")}
        </div>
        <div>
          <label className="font-medium" htmlFor="journal-occurredAt">
            When
          </label>
          <input
            id="journal-occurredAt"
            type="datetime-local"
            className="input input-bordered w-full"
            aria-required="true"
            value={values.occurredAt}
            onChange={(e) => edit("occurredAt", e.target.value)}
            {...describe("occurredAt")}
          />
          {error("occurredAt")}
        </div>
      </div>

      {text("body", "What happened", LIMITS.body, 4, true)}

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="font-medium" htmlFor="journal-stageId">
            Stage
          </label>
          <select
            id="journal-stageId"
            className="select select-bordered w-full"
            value={values.stageId}
            onChange={(e) => edit("stageId", e.target.value)}
            disabled={!quest}
            {...describe("stageId")}
          >
            <option value="">Not set</option>
            {(quest?.stages ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          {error("stageId")}
        </div>
        <div>
          <label className="font-medium" htmlFor="journal-subquestId">
            Subquest
          </label>
          <select
            id="journal-subquestId"
            className="select select-bordered w-full"
            value={values.subquestId}
            onChange={(e) => edit("subquestId", e.target.value)}
            disabled={!quest}
            {...describe("subquestId")}
          >
            <option value="">Not set</option>
            {subquestOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          {error("subquestId")}
        </div>
        <div>
          <label className="font-medium" htmlFor="journal-milestoneId">
            Milestone
          </label>
          <select
            id="journal-milestoneId"
            className="select select-bordered w-full"
            value={values.milestoneId}
            onChange={(e) => edit("milestoneId", e.target.value)}
            disabled={!quest}
            {...describe("milestoneId")}
          >
            <option value="">Not set</option>
            {milestoneOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
          {error("milestoneId")}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="font-medium" htmlFor="journal-workUrl">
            Work link
          </label>
          <input
            id="journal-workUrl"
            type="url"
            inputMode="url"
            className="input input-bordered w-full"
            placeholder="https://"
            value={values.workUrl}
            onChange={(e) => edit("workUrl", e.target.value)}
            {...describe("workUrl")}
          />
          {error("workUrl")}
        </div>
        <div>
          <label className="font-medium" htmlFor="journal-workStatus">
            Link status
          </label>
          <select
            id="journal-workStatus"
            className="select select-bordered w-full"
            value={values.workStatus}
            onChange={(e) => edit("workStatus", e.target.value)}
            {...describe("workStatus", "journal-workStatus-help")}
          >
            <option value="">Not set</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
          </select>
          <p id="journal-workStatus-help" className="text-xs opacity-60">
            Describes the linked work only. Questward does not open or check the link.
          </p>
          {error("workStatus")}
        </div>
      </div>

      {text("contribution", "My contribution", LIMITS.note)}
      {text("result", "Result", LIMITS.note)}
      {text("lesson", "Lesson", LIMITS.note)}
      {text("resumeNote", "Resume note", LIMITS.note)}

      {notice === "signedOut" ? (
        <div role="alert" className="alert alert-warning flex-wrap">
          <span>
            You are signed out. Your entry has not been saved and is still here.{" "}
            <a
              className="link font-medium"
              href={config.auth.loginUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Sign in (opens in a new tab)
            </a>
            , then press Save entry again.
          </span>
        </div>
      ) : null}
      {notice === "retry" || notice === "other" ? (
        <div role="alert" className="alert alert-warning flex-wrap">
          <span>{noticeText}</span>
        </div>
      ) : null}

      <button type="submit" className="btn btn-primary" disabled={submitting}>
        {submitting ? "Saving…" : "Save entry"}
      </button>
    </form>
  );
}
