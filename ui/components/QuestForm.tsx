"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import apiClient from "@/libs/api";

// The draft lives only in component state, so it disappears with the page.
const QuestForm = () => {
  const router = useRouter();
  const [title, setTitle] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError("");

    try {
      await apiClient.post("/quests", { title });
      setTitle("");
      router.refresh();
    } catch (err) {
      setError(err?.message || "Could not create the quest");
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
          className="input input-bordered grow placeholder:opacity-60"
          value={title}
          readOnly={isSubmitting}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button
          className="btn btn-primary"
          type="submit"
          disabled={isSubmitting}
        >
          {isSubmitting && (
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
