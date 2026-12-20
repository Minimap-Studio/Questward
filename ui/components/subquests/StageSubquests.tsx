"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import config from "@/config";
import type { Quest, Stage } from "@/libs/quests/schema";
import type { SubquestDetail, SubquestSummary } from "@/libs/subquests/schema";
import { call, stageUrl, subquestPath } from "./api";
import NewSubquestForm from "./NewSubquestForm";

type State =
  | { status: "loading" }
  | { status: "ready"; stageName: string; archived: boolean; subquests: SubquestSummary[] }
  | { status: "notfound" }
  | { status: "error" }
  | { status: "signin" };

// One stage's subquests: the list, and the form that adds one.
const StageSubquests = ({ questId, stageId }: { questId: string; stageId: string }) => {
  const [state, setState] = useState<State>({ status: "loading" });
  const [creating, setCreating] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(async () => {
    const [quest, list] = await Promise.all([
      call<{ quest: Quest; stages: Stage[] }>(`/api/quests/${questId}`),
      call<{ subquests: SubquestSummary[] }>(stageUrl(questId, stageId)),
    ]);

    const stage = quest.data?.stages.find((s) => s.id === stageId);

    if (quest.status === 401 || list.status === 401) setState({ status: "signin" });
    else if (quest.status === 404 || list.status === 404 || (quest.ok && !stage)) {
      setState({ status: "notfound" });
    } else if (!quest.ok || !list.ok || !stage || !list.data) setState({ status: "error" });
    else {
      setState({
        status: "ready",
        stageName: stage.name,
        archived: stage.archivedAt !== null,
        subquests: list.data.subquests,
      });
    }
  }, [questId, stageId]);

  useEffect(() => {
    load();
  }, [load]);

  switch (state.status) {
    case "loading":
      return (
        <p role="status" className="opacity-70">
          Loading subquests…
        </p>
      );
    case "notfound":
      return (
        <p role="alert">
          Stage not found.{" "}
          <Link className="link" href="/dashboard/quests">
            Back to your quests
          </Link>
        </p>
      );
    case "signin":
      return (
        <p role="alert">
          You are signed out.{" "}
          <a className="link" href={config.auth.loginUrl}>
            Sign in
          </a>{" "}
          to see these subquests.
        </p>
      );
    case "error":
      return (
        <div role="alert" className="alert alert-warning flex-wrap">
          <span>Could not load the subquests.</span>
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

  const created = async (detail: SubquestDetail) => {
    setCreating(false);
    setAnnouncement(`Subquest "${detail.subquest.title}" saved to the backlog.`);
    await load();
  };

  return (
    <div className="space-y-6">
      <h1 className="text-3xl md:text-4xl font-extrabold">{state.stageName}</h1>

      <section aria-labelledby="subquests-heading" className="space-y-4">
        <h2 id="subquests-heading" className="text-xl font-bold">
          Subquests
        </h2>

        <p role="status" className="text-sm opacity-70">
          {announcement}
        </p>

        {state.subquests.length === 0 ? (
          <p>No subquests in this stage yet.</p>
        ) : (
          <ul className="space-y-2">
            {state.subquests.map((subquest) => (
              <li key={subquest.id} className="rounded-box bg-base-200 px-4 py-3">
                <Link
                  className="link font-medium"
                  href={subquestPath(questId, stageId, subquest.id)}
                >
                  {subquest.title}
                </Link>{" "}
                <span className="badge badge-neutral">{subquest.status}</span>
                <p className="text-sm opacity-70 mt-1">
                  {subquest.completedMilestoneCount} of {subquest.milestoneCount} milestones
                  complete
                </p>
              </li>
            ))}
          </ul>
        )}

        {state.archived ? (
          <p className="text-sm opacity-70">This stage is archived, so it takes no new subquests.</p>
        ) : creating ? (
          <NewSubquestForm
            questId={questId}
            stageId={stageId}
            onCreated={created}
            onCancel={() => setCreating(false)}
          />
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            New subquest
          </button>
        )}
      </section>
    </div>
  );
};

export default StageSubquests;
