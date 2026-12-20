"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import config from "@/config";
import { callApi } from "@/libs/quests/client";
import type { Quest, Stage } from "@/libs/quests/schema";
import QuestEditorForm from "./QuestEditorForm";

type State =
  | { status: "loading" }
  | { status: "ready"; quest: Quest; stages: Stage[] }
  | { status: "notfound" }
  | { status: "error" }
  | { status: "signin" };

// Loads one quest, then hands it to the form. The form owns everything after that.
const QuestEditor = ({ questId }: { questId: string }) => {
  const [state, setState] = useState<State>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    const result = await callApi<{ quest: Quest; stages: Stage[] }>(`/api/quests/${questId}`);

    if (result.ok) setState({ status: "ready", ...result.data });
    else if (result.status === 404) setState({ status: "notfound" });
    else if (result.status === 401) setState({ status: "signin" });
    else setState({ status: "error" });
  }, [questId]);

  useEffect(() => {
    load();
  }, [load]);

  switch (state.status) {
    case "loading":
      return (
        <p role="status" className="opacity-70">
          Loading the quest…
        </p>
      );
    case "notfound":
      return (
        <p role="alert">
          Quest not found.{" "}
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
          to edit this quest.
        </p>
      );
    case "error":
      return (
        <div role="alert" className="alert alert-warning flex-wrap">
          <span>Could not load this quest.</span>
          <button type="button" className="btn btn-sm" onClick={load}>
            Retry
          </button>
        </div>
      );
    default:
      return <QuestEditorForm initial={{ quest: state.quest, stages: state.stages }} />;
  }
};

export default QuestEditor;
