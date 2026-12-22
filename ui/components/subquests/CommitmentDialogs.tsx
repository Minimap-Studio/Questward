"use client";

// The dialogs that move a project in or out of one of the user's two active
// roles (B005): activate (with pause, complete, replace or leave in backlog when
// both roles are full) and release (pause or archive an active project). They use
// the same fetch wrapper as the rest of the subquest screens, so no error path
// redirects or unmounts the dialog: the chosen role and the typed reason survive
// every recoverable failure, and the buttons are disabled while a request runs.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import Modal from "@/components/Modal";
import { callApi, type ApiResult } from "@/libs/quests/client";
import {
  COPY,
  REASON_MAX,
  type Commitment,
  type CommitmentError,
  type Commitments,
  type ReleaseTarget,
  type Role,
} from "@/libs/commitments/contract";

type Result<T> = Omit<ApiResult<T>, "error"> & { error?: CommitmentError | null };
const call = <T,>(url: string, init?: { method?: string; body?: unknown }) =>
  callApi<T>(url, init) as Promise<Result<T>>;

const label = (role: Role) => (role === "primary" ? "Primary" : "Secondary");
const promotion = (title: string) => `${title} will become your primary project.`;

type Choice = "pause" | "complete" | "replace" | "leave";
type Target = { id: string; title: string; role: Role };

/** What to tell the user when a request failed. Their input is still on screen. */
function failure(result: Result<unknown>): string {
  if (result.status === 401) return "You are signed out. Your input is still here.";
  if (result.status === 0) return "Could not reach the server. Your input is still here. Try again.";
  if (result.status === 404) return "This project was not found. It may have been removed.";
  if (result.status >= 500 || !result.error?.error) {
    return "Something went wrong. Your input is still here. Try again.";
  }
  return result.error.error;
}

// Loads the commitments when the dialog opens, and keeps them current: every
// answer, a 409 included, carries the latest.
function useCommitments(open: boolean) {
  const [commitments, setCommitments] = useState<Commitments | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    const result = await call<Commitments>("/api/commitments");
    if (result.ok && result.data) setCommitments(result.data);
    else setLoadFailed(true);
  }, []);

  useEffect(() => {
    if (open) {
      setCommitments(null);
      load();
    }
  }, [open, load]);

  return { commitments, setCommitments, loadFailed, load };
}

const Existing = ({ commitments }: { commitments: Commitments }) => (
  <div className="space-y-1">
    <h3 className="font-medium">Your active projects</h3>
    <ul className="space-y-1">
      {(["primary", "secondary"] as const).map((role) => {
        const item: Commitment | null = commitments[role];
        return (
          <li key={role} className="break-words">
            <span className="font-medium">{label(role)}: </span>
            {item ? (
              <>
                {item.title} <span className="opacity-70">({item.questTitle})</span>
              </>
            ) : (
              <span className="opacity-70">None</span>
            )}
          </li>
        );
      })}
    </ul>
  </div>
);

const ReasonField = ({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: Dispatch<SetStateAction<string>>;
  disabled: boolean;
}) => (
  <div>
    <label className="font-medium" htmlFor={id}>
      Reason (optional)
    </label>
    <textarea
      id={id}
      className="textarea textarea-bordered w-full"
      rows={2}
      maxLength={REASON_MAX}
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

const Radio = ({
  name,
  value,
  checked,
  disabled,
  onChange,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
  children: ReactNode;
}) => (
  <label className="flex items-start gap-2 cursor-pointer">
    <input
      type="radio"
      className="radio radio-sm mt-1"
      name={name}
      value={value}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
    <span className="break-words">{children}</span>
  </label>
);

const Status = ({ notice, error }: { notice: string | null; error: string | null }) => (
  <>
    {notice && (
      <p role="status" className="alert alert-info">
        {notice}
      </p>
    )}
    {error && (
      <p role="alert" className="text-error text-sm">
        {error}
      </p>
    )}
  </>
);

// Closing is the dialog's own state: Modal hands back a boolean setter.
const closer =
  (open: boolean, onClose: () => void): Dispatch<SetStateAction<boolean>> =>
  (value) => {
    const next = typeof value === "function" ? value(open) : value;
    if (!next) onClose();
  };

export function ActivateDialog({
  open,
  subquest,
  onClose,
  onChanged,
}: {
  open: boolean;
  subquest: { id: string; title: string };
  onClose: () => void;
  onChanged: () => void;
}) {
  const { commitments, setCommitments, loadFailed, load } = useCommitments(open);
  const [secondaryOrReplace, setSecondaryOrReplace] = useState<"secondary" | "replace">("secondary");
  const [choice, setChoice] = useState<Choice | null>(null);
  const [target, setTarget] = useState<Role>("primary");
  const [replaceRole, setReplaceRole] = useState<Role>("primary");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  // A fresh dialog starts clean.
  useEffect(() => {
    if (!open) {
      setSecondaryOrReplace("secondary");
      setChoice(null);
      setTarget("primary");
      setReplaceRole("primary");
      setReason("");
      setNotice(null);
      setError(null);
    }
  }, [open]);

  const count = commitments ? Number(!!commitments.primary) + Number(!!commitments.secondary) : 0;
  const full = count === 2;
  const onlyPrimary = !!commitments?.primary && !commitments.secondary;

  // What one confirm would do, from the commitments and the choices made so far.
  type Action =
    | { kind: "activate"; role: Role }
    | { kind: "release"; to: ReleaseTarget; outgoing: Target }
    | { kind: "replace"; outgoing: Target; role: Role }
    | { kind: "leave" }
    | null;

  const projectOf = (role: Role): Target | null => {
    const item = commitments?.[role];
    return item ? { id: item.id, title: item.title, role } : null;
  };

  let action: Action = null;
  if (commitments) {
    if (count === 0) action = { kind: "activate", role: "primary" };
    else if (onlyPrimary) {
      action =
        secondaryOrReplace === "secondary"
          ? { kind: "activate", role: "secondary" }
          : { kind: "replace", outgoing: projectOf("primary")!, role: "primary" };
    } else if (full && choice) {
      const outgoing = projectOf(target);
      if (choice === "leave") action = { kind: "leave" };
      else if (outgoing && choice === "replace") action = { kind: "replace", outgoing, role: replaceRole };
      else if (outgoing) action = { kind: "release", to: choice === "pause" ? "paused" : "completed", outgoing };
    }
  }

  const needsReason = action?.kind === "release" || action?.kind === "replace";
  // The title of the project that takes over as primary when the primary leaves.
  const promoted =
    action?.kind === "release" && action.outgoing.role === "primary" ? commitments?.secondary?.title : null;
  const replacePromoted =
    action?.kind === "replace" && commitments?.secondary && action.outgoing.role === "primary" && action.role === "secondary"
      ? commitments.secondary.title
      : null;

  const confirmLabel = !action
    ? "Confirm"
    : action.kind === "activate"
      ? `Activate as ${label(action.role)}`
      : action.kind === "release"
        ? action.to === "paused"
          ? "Pause project"
          : "Complete project"
        : action.kind === "replace"
          ? "Replace project"
          : "Leave in backlog";

  const confirm = async () => {
    if (!action || !commitments || inFlight.current) return;
    if (action.kind === "leave") {
      onClose();
      return;
    }

    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    setError(null);

    const body =
      action.kind === "activate"
        ? { subquestId: subquest.id, role: action.role, revision: commitments.revision }
        : action.kind === "release"
          ? {
              subquestId: action.outgoing.id,
              to: action.to,
              revision: commitments.revision,
              reason,
            }
          : {
              outgoingId: action.outgoing.id,
              incomingId: subquest.id,
              role: action.role,
              revision: commitments.revision,
              reason,
            };
    const path = action.kind === "activate" ? "activate" : action.kind === "release" ? "release" : "replace";

    const result = await call<Commitments>(`/api/commitments/${path}`, { method: "POST", body });
    inFlight.current = false;
    setBusy(false);

    if (result.ok && result.data) {
      if (action.kind === "release") {
        // Pause or complete frees a role, and nothing is activated until the user
        // confirms again with the new commitments in front of them.
        setCommitments(result.data);
        setChoice(null);
        setSecondaryOrReplace("secondary");
        setReason("");
        setNotice(
          `${action.outgoing.title} is now ${action.to === "paused" ? "paused" : "completed"}. Review your commitments and confirm the activation.`
        );
        onChanged();
        return;
      }
      onChanged();
      onClose();
      return;
    }

    // Anything the server refused with a 409 carries the commitments it has now.
    if (result.status === 409 && result.error?.commitments) setCommitments(result.error.commitments);
    else if (result.status === 409) load();

    if (result.status === 409 && result.error?.code === "stale") setNotice(COPY.stale);
    else setError(failure(result));
  };

  return (
    <Modal
      isModalOpen={open}
      setIsModalOpen={closer(open, onClose)}
      title="Activate project"
      dismissible={!busy}
    >
      <div className="space-y-4">
        <p className="break-words">
          <span className="font-medium">Project: </span>
          {subquest.title}
        </p>

        {!commitments && !loadFailed && (
          <p role="status" className="opacity-70">
            Loading your commitments…
          </p>
        )}
        {loadFailed && (
          <div role="alert" className="alert alert-warning flex-wrap">
            <span>Could not load your commitments.</span>
            <button type="button" className="btn btn-sm" onClick={load}>
              Retry
            </button>
          </div>
        )}

        {commitments && (
          <>
            <Existing commitments={commitments} />

            {count === 0 && (
              <p>
                This will be your <strong>Primary</strong> project. Your first active project is always primary.
              </p>
            )}

            {onlyPrimary && (
              <fieldset className="space-y-2" disabled={busy}>
                <legend className="font-medium">Role</legend>
                <Radio
                  name="activation"
                  value="secondary"
                  checked={secondaryOrReplace === "secondary"}
                  disabled={busy}
                  onChange={() => setSecondaryOrReplace("secondary")}
                >
                  Secondary
                </Radio>
                <Radio
                  name="activation"
                  value="replace"
                  checked={secondaryOrReplace === "replace"}
                  disabled={busy}
                  onChange={() => setSecondaryOrReplace("replace")}
                >
                  Replace one: pause {commitments.primary?.title} and make this your primary project
                </Radio>
              </fieldset>
            )}

            {full && (
              <>
                <p>{COPY.capacity}</p>
                <fieldset className="space-y-2" disabled={busy}>
                  <legend className="font-medium">What would you like to do?</legend>
                  {(
                    [
                      ["pause", "Pause one"],
                      ["complete", "Complete one"],
                      ["replace", "Replace one"],
                      ["leave", "Leave in backlog"],
                    ] as const
                  ).map(([value, text]) => (
                    <Radio
                      key={value}
                      name="choice"
                      value={value}
                      checked={choice === value}
                      disabled={busy}
                      onChange={() => {
                        setChoice(value);
                        setError(null);
                      }}
                    >
                      {text}
                    </Radio>
                  ))}
                </fieldset>

                {choice && choice !== "leave" && (
                  <fieldset className="space-y-2" disabled={busy}>
                    <legend className="font-medium">Which project?</legend>
                    {(["primary", "secondary"] as const).map((role) => (
                      <Radio
                        key={role}
                        name="target"
                        value={role}
                        checked={target === role}
                        disabled={busy}
                        onChange={() => setTarget(role)}
                      >
                        {label(role)}: {commitments[role]?.title}
                      </Radio>
                    ))}
                  </fieldset>
                )}

                {choice === "replace" && (
                  <fieldset className="space-y-2" disabled={busy}>
                    <legend className="font-medium">Role for {subquest.title}</legend>
                    {(["primary", "secondary"] as const).map((role) => (
                      <Radio
                        key={role}
                        name="replace-role"
                        value={role}
                        checked={replaceRole === role}
                        disabled={busy}
                        onChange={() => setReplaceRole(role)}
                      >
                        {label(role)}
                      </Radio>
                    ))}
                  </fieldset>
                )}

                {choice === "leave" && <p>{subquest.title} stays in your backlog and nothing changes.</p>}
              </>
            )}

            {promoted && <p role="status">{promotion(promoted)}</p>}
            {replacePromoted && <p role="status">{promotion(replacePromoted)}</p>}
            {action?.kind === "replace" && (
              <p>
                {action.outgoing.title} will be paused and {subquest.title} will be your{" "}
                <strong>{label(action.role)}</strong> project.
              </p>
            )}

            {needsReason && (
              <ReasonField id="commitment-reason" value={reason} onChange={setReason} disabled={busy} />
            )}
          </>
        )}

        <Status notice={notice} error={error} />

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !action}
            onClick={confirm}
          >
            {busy && <span className="loading loading-spinner loading-xs"></span>}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Pausing or archiving an active project. Releasing a primary promotes the
// secondary, so the dialog says which one before the user confirms.
export function ReleaseDialog({
  open,
  to,
  subquest,
  onClose,
  onChanged,
}: {
  open: boolean;
  to: Exclude<ReleaseTarget, "completed">;
  subquest: { id: string; title: string };
  onClose: () => void;
  onChanged: () => void;
}) {
  const { commitments, setCommitments, loadFailed, load } = useCommitments(open);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!open) {
      setReason("");
      setNotice(null);
      setError(null);
    }
  }, [open]);

  const isPrimary = commitments?.primary?.id === subquest.id;
  const isActive = isPrimary || commitments?.secondary?.id === subquest.id;
  const promoted = isPrimary ? commitments?.secondary?.title : null;
  const verb = to === "paused" ? "Pause" : "Archive";

  const confirm = async () => {
    if (!commitments || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    setError(null);

    const result = await call<Commitments>("/api/commitments/release", {
      method: "POST",
      body: { subquestId: subquest.id, to, revision: commitments.revision, reason },
    });
    inFlight.current = false;
    setBusy(false);

    if (result.ok) {
      onChanged();
      onClose();
      return;
    }
    if (result.status === 409 && result.error?.commitments) setCommitments(result.error.commitments);
    else if (result.status === 409) load();

    if (result.status === 409 && result.error?.code === "stale") setNotice(COPY.stale);
    else setError(failure(result));
  };

  return (
    <Modal
      isModalOpen={open}
      setIsModalOpen={closer(open, onClose)}
      title={`${verb} project`}
      dismissible={!busy}
    >
      <div className="space-y-4">
        <p className="break-words">
          <span className="font-medium">Project: </span>
          {subquest.title}
        </p>

        {!commitments && !loadFailed && (
          <p role="status" className="opacity-70">
            Loading your commitments…
          </p>
        )}
        {loadFailed && (
          <div role="alert" className="alert alert-warning flex-wrap">
            <span>Could not load your commitments.</span>
            <button type="button" className="btn btn-sm" onClick={load}>
              Retry
            </button>
          </div>
        )}

        {commitments && (
          <>
            <Existing commitments={commitments} />
            {promoted && <p role="status">{promotion(promoted)}</p>}
            {!isActive && <p role="alert">This project is no longer active.</p>}
            <ReasonField id="release-reason" value={reason} onChange={setReason} disabled={busy} />
          </>
        )}

        <Status notice={notice} error={error} />

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !commitments || !isActive}
            onClick={confirm}
          >
            {busy && <span className="loading loading-spinner loading-xs"></span>}
            {verb} project
          </button>
        </div>
      </div>
    </Modal>
  );
}
