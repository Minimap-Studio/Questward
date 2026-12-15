"use client";

import { FormEvent, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import apiClient from "@/libs/api";

// The draft lives only in component state, so it disappears with the page.
const QuestForm = () => {
  const router = useRouter();
  const [title, setTitle] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  // Pending until the refreshed list has arrived.
  const [isRefreshing, startRefresh] = useTransition();
  const isBusy = isSubmitting || isRefreshing;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError("");

    try {
      await apiClient.post("/quests", { title }, { skipErrorToast: true });
      setTitle("");
      startRefresh(() => router.refresh());
    } catch (err) {
      // Only a 400 says something the user can act on.
      setError(
        err?.response?.status === 400
          ? err.message
          : "Could not create the quest. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form className="space-y-2" onSubmit={handleSubmit}>
      <div className="flex gap-2">
        <input
          required
          type="text"
          aria-label="Quest title"
          placeholder="Quest title"
          // Stops the browser from restoring a draft after reload or Back.
          autoComplete="off"
          className="input input-bordered grow min-w-0 placeholder:opacity-60"
          value={title}
          readOnly={isSubmitting}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button
          className="btn btn-primary"
          type="submit"
          disabled={isBusy}
        >
          {isBusy && (
            <span className="loading loading-spinner loading-xs"></span>
          )}
          Add quest
        </button>
      </div>
      {error && (
        <p role="alert" className="text-error text-sm">
          {error}
        </p>
      )}
    </form>
  );
};

export default QuestForm;
