"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import config from "@/config";
import { callApi } from "@/libs/quests/client";
import type { QuestSummary } from "@/libs/quests/schema";

type State =
  | { status: "loading" }
  | { status: "ready"; quests: QuestSummary[] }
  | { status: "error" }
  | { status: "signin" };

const QuestList = () => {
  const [state, setState] = useState<State>({ status: "loading" });

  const load = async () => {
    setState({ status: "loading" });
    const result = await callApi<QuestSummary[]>("/api/quests");

    if (result.ok) setState({ status: "ready", quests: result.data });
    else setState({ status: result.status === 401 ? "signin" : "error" });
  };

  useEffect(() => {
    load();
  }, []);

  if (state.status === "loading") {
    return (
      <p role="status" className="opacity-70">
        Loading your quests…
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
        to see your quests.
      </p>
    );
  }

  if (state.status === "error") {
    return (
      <div role="alert" className="alert alert-warning flex-wrap">
        <span>Could not load your quests.</span>
        <button type="button" className="btn btn-sm" onClick={load}>
          Retry
        </button>
      </div>
    );
  }

  if (state.quests.length === 0) {
    return (
      <div className="space-y-4">
        <p>No quests yet. Start with an ambition you care about.</p>
        <Link className="btn btn-primary" href="/dashboard/quests/new">
          New quest
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Link className="btn btn-primary" href="/dashboard/quests/new">
        New quest
      </Link>
      <ul className="space-y-2">
        {state.quests.map((quest) => (
          <li key={quest.id}>
            <Link
              href={`/dashboard/quests/${quest.id}`}
              className="block rounded-box bg-base-200 px-4 py-3 break-words hover:bg-base-300"
            >
              <span className="font-medium">{quest.title}</span>
              {quest.deadline && <span className="block text-sm opacity-70">Deadline {quest.deadline}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default QuestList;
