"use client";

import { Dispatch, FormEvent, useRef, useState } from "react";
import config from "@/config";
import { fieldErrorsOf } from "@/libs/quests/schema";
import {
  createSubquestSchema,
  EFFORTS,
  IMPORTANCES,
  LIMITS,
  type SubquestDetail,
} from "@/libs/subquests/schema";
import { call, failureMessage, stageUrl } from "./api";

type Row = { key: number; title: string; outcomeStatement: string };

let counter = 0;
const blankRow = (): Row => ({ key: ++counter, title: "", outcomeStatement: "" });

// The form behind "New subquest". Everything typed lives in this component's
// state, and no failure replaces it, so a failed save keeps every field.
const NewSubquestForm = ({
  questId,
  stageId,
  onCreated,
  onCancel,
}: {
  questId: string;
  stageId: string;
  onCreated: Dispatch<SubquestDetail>;
  onCancel: () => void;
}) => {
  const [title, setTitle] = useState("");
  const [intendedOutcome, setIntendedOutcome] = useState("");
  const [effort, setEffort] = useState("");
  const [deadline, setDeadline] = useState("");
  const [importance, setImportance] = useState("");
  const [rows, setRows] = useState<Row[]>(() => [blankRow()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);

  const updateRow = (key: number, change: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const moveRow = (index: number, by: -1 | 1) =>
    setRows((current) => {
      const next = [...current];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The stage page can sit inside other forms through React's tree; this one is its own.
    event.stopPropagation();
    if (busy.current) return;

    const payload = {
      title,
      intendedOutcome,
      effort,
      deadline,
      importance,
      milestones: rows.map(({ title, outcomeStatement }) => ({ title, outcomeStatement })),
    };
    const parsed = createSubquestSchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(fieldErrorsOf(parsed.error));
      setFailure(null);
      return;
    }

    busy.current = true;
    setSubmitting(true);
    setErrors({});
    setFailure(null);
    setSignedOut(false);

    const result = await call<SubquestDetail>(stageUrl(questId, stageId), {
      method: "POST",
      body: parsed.data,
    });

    busy.current = false;
    setSubmitting(false);

    if (result.ok && result.data) return onCreated(result.data);

    if (result.status === 401) setSignedOut(true);
    if (result.status === 400 && result.error?.fieldErrors) setErrors(result.error.fieldErrors);
    setFailure(failureMessage(result, "Try saving again."));
  };

  const error = (name: string) =>
    errors[name] ? (
      <p id={`new-subquest-${name}-error`} className="text-error text-sm mt-1">
        {errors[name]}
      </p>
    ) : null;

  const invalid = (name: string) => ({
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `new-subquest-${name}-error` : undefined,
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-box border border-base-300 p-4">
      <h3 className="text-lg font-bold">New subquest</h3>

      <div>
        <label className="font-medium" htmlFor="new-subquest-title">
          Title
        </label>
        <input
          id="new-subquest-title"
          type="text"
          autoComplete="off"
          aria-required="true"
          className="input input-bordered w-full"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          {...invalid("title")}
        />
        {error("title")}
      </div>

      <div>
        <label className="font-medium" htmlFor="new-subquest-outcome">
          Intended outcome
        </label>
        <textarea
          id="new-subquest-outcome"
          aria-required="true"
          className="textarea textarea-bordered w-full"
          rows={3}
          value={intendedOutcome}
          onChange={(e) => setIntendedOutcome(e.target.value)}
          {...invalid("intendedOutcome")}
        />
        {error("intendedOutcome")}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="font-medium" htmlFor="new-subquest-effort">
            Effort
          </label>
          <select
            id="new-subquest-effort"
            className="select select-bordered w-full"
            value={effort}
            onChange={(e) => setEffort(e.target.value)}
          >
            <option value="">Not set</option>
            {EFFORTS.map((value) => (
              <option key={value} value={value}>
                {value[0].toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="font-medium" htmlFor="new-subquest-deadline">
            Deadline
          </label>
          <input
            id="new-subquest-deadline"
            type="date"
            className="input input-bordered w-full"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            {...invalid("deadline")}
          />
          {error("deadline")}
        </div>
        <div>
          <label className="font-medium" htmlFor="new-subquest-importance">
            Importance
          </label>
          <select
            id="new-subquest-importance"
            className="select select-bordered w-full"
            value={importance}
            onChange={(e) => setImportance(e.target.value)}
          >
            <option value="">Not set</option>
            {IMPORTANCES.map((value) => (
              <option key={value} value={value}>
                {value[0].toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="font-medium">Milestones</legend>
        {error("milestones")}
        <ol className="space-y-3">
          {rows.map((row, index) => (
            <li
              key={row.key}
              role="group"
              aria-label={`Milestone ${index + 1}`}
              className="rounded-box bg-base-200 p-3 space-y-2"
            >
              <div>
                <label className="font-medium" htmlFor={`new-milestone-${row.key}-title`}>
                  Title
                </label>
                <input
                  id={`new-milestone-${row.key}-title`}
                  type="text"
                  autoComplete="off"
                  aria-required="true"
                  className="input input-bordered w-full"
                  value={row.title}
                  onChange={(e) => updateRow(row.key, { title: e.target.value })}
                  {...invalid(`milestones.${index}.title`)}
                />
                {error(`milestones.${index}.title`)}
              </div>
              <div>
                <label className="font-medium" htmlFor={`new-milestone-${row.key}-outcome`}>
                  Outcome statement
                </label>
                <textarea
                  id={`new-milestone-${row.key}-outcome`}
                  aria-required="true"
                  className="textarea textarea-bordered w-full"
                  rows={2}
                  value={row.outcomeStatement}
                  onChange={(e) => updateRow(row.key, { outcomeStatement: e.target.value })}
                  {...invalid(`milestones.${index}.outcomeStatement`)}
                />
                {error(`milestones.${index}.outcomeStatement`)}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Move milestone ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => moveRow(index, -1)}
                >
                  Up
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Move milestone ${index + 1} down`}
                  disabled={index === rows.length - 1}
                  onClick={() => moveRow(index, 1)}
                >
                  Down
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  aria-label={`Remove milestone ${index + 1}`}
                  disabled={rows.length <= 1}
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="btn btn-sm"
          disabled={rows.length >= LIMITS.milestones}
          onClick={() => setRows((current) => [...current, blankRow()])}
        >
          Add milestone row
        </button>
        {rows.length >= LIMITS.milestones && (
          <span className="text-sm opacity-70 ml-2">
            Use {LIMITS.milestones} milestones or fewer.
          </span>
        )}
      </fieldset>

      {failure && (
        <div role="alert" className="alert alert-warning flex-wrap">
          <span>{failure}</span>
          {signedOut && (
            <a className="link" href={config.auth.loginUrl} target="_blank" rel="noreferrer">
              Sign in (opens in a new tab)
            </a>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting && <span className="loading loading-spinner loading-xs"></span>}
          Save subquest
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
};

export default NewSubquestForm;
