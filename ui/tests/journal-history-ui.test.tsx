// @vitest-environment jsdom
// The journal history and the resume note (B012), driven through fetch. What matters: a
// failed load is not an empty journal, load more never repeats an entry, a parent that
// is gone says "missing", text stays text, and no failed save loses the typed note.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import JournalHistory from "@/components/journal/JournalHistory";
import ResumeNote from "@/components/journal/ResumeNote";
import type { HistoryEntry, HistoryPage } from "@/libs/journal/history";

type Call = { url: string; method: string; body: any };
let calls: Call[];
type Answer = Response | Error | Promise<Response | Error>;
let handler: (call: Call) => Answer;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [QUEST, SUBQUEST] = [id(1), id(2)];

beforeEach(() => {
  calls = [];
  handler = () => reply(500, { error: "Something went wrong", code: "server_error" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const call = {
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const answer = await handler(call);
      if (answer instanceof Error) throw answer;
      return answer;
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const entry = (n: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: id(100 + n),
  entryType: "reflection",
  origin: "manual",
  occurredAt: "2026-12-20T10:00:00.000000Z",
  createdAt: "2026-12-20T10:00:00.000000Z",
  body: `Entry ${n}`,
  workUrl: null,
  workStatus: null,
  contribution: null,
  result: null,
  lesson: null,
  resumeNote: null,
  stage: null,
  subquest: null,
  milestone: null,
  ...over,
});

const pageOf = (entries: HistoryEntry[], nextCursor: string | null = null): HistoryPage => ({
  entries,
  nextCursor,
});

describe("JournalHistory", () => {
  it("shows an entry's type, date, parents, body, link, lesson and decision context", async () => {
    render(
      <JournalHistory
        questId={QUEST}
        initial={pageOf([
          entry(1, {
            entryType: "artifact",
            body: "Shipped the draft",
            stage: { id: id(10), title: "Foundations" },
            subquest: { id: id(11), title: "Newsletter" },
            milestone: { id: id(12), title: "Issue one" },
            workUrl: "https://example.com/draft",
            workStatus: "published",
            contribution: "I wrote it",
            result: "Ten readers",
            lesson: "Ship earlier",
            resumeNote: "Start with the outline",
          }),
        ])}
      />
    );
    const item = screen.getByRole("listitem");
    expect(within(item).getByText("Artifact")).toBeInTheDocument();
    expect(within(item).getByText("Stage: Foundations")).toBeInTheDocument();
    expect(within(item).getByText("Project: Newsletter")).toBeInTheDocument();
    expect(within(item).getByText("Milestone: Issue one")).toBeInTheDocument();
    expect(within(item).getByText("Shipped the draft")).toBeInTheDocument();
    expect(within(item).getByText("Published")).toBeInTheDocument();
    expect(item.textContent).toContain("I wrote it");
    expect(item.textContent).toContain("Ten readers");
    expect(item.textContent).toContain("Ship earlier");
    expect(item.textContent).toContain("Start with the outline");
    expect(item.querySelector("time")).toHaveAttribute("datetime", "2026-12-20T10:00:00.000000Z");
  });

  it("omits fields that are empty", () => {
    render(<JournalHistory questId={QUEST} initial={pageOf([entry(1)])} />);
    const text = screen.getByRole("listitem").textContent ?? "";
    for (const label of ["Stage:", "Project:", "Milestone:", "Lesson", "Result", "contribution", "Resume note"]) {
      expect(text).not.toContain(label);
    }
  });

  it("says missing for a parent that is gone, and shows no old title", () => {
    render(
      <JournalHistory
        questId={QUEST}
        initial={pageOf([entry(1, { stage: { id: id(10), title: null }, subquest: { id: id(11), title: null } })])}
      />
    );
    const text = screen.getByRole("listitem").textContent ?? "";
    expect(text).toContain("Stage: missing");
    expect(text).toContain("Project: missing");
  });

  it("shows a replaced resume note once, not again under its own entry", () => {
    render(
      <JournalHistory questId={QUEST} initial={pageOf([entry(1, { body: "Same words", resumeNote: "Same words" })])} />
    );
    expect(screen.getAllByText("Same words")).toHaveLength(1);
    expect(screen.queryByText("Resume note:")).toBeNull();
  });

  it("links only http and https, with rel noopener noreferrer, and shows other schemes as text", () => {
    render(
      <JournalHistory
        questId={QUEST}
        initial={pageOf([
          entry(1, { workUrl: "https://example.com/a" }),
          entry(2, { workUrl: "javascript:alert(1)" }),
          entry(3, { workUrl: "data:text/html,<b>x</b>" }),
        ])}
      />
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://example.com/a");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("javascript:alert(1)")).toBeInTheDocument();
  });

  it("renders bodies as plain text, never as markup", () => {
    const { container } = render(
      <JournalHistory questId={QUEST} initial={pageOf([entry(1, { body: "<b>bold</b> <img src=x onerror=alert(1)>" })])} />
    );
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("<b>bold</b> <img src=x onerror=alert(1)>")).toBeInTheDocument();
  });

  it("shows the empty state only for a journal that is really empty", () => {
    render(<JournalHistory questId={QUEST} initial={pageOf([])} />);
    expect(screen.getByText("No journal entries yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows a failed load as an error with Retry, never as an empty journal", async () => {
    render(<JournalHistory questId={QUEST} initial={null} />);
    expect(await screen.findByText("Could not load the journal.")).toBeInTheDocument();
    expect(screen.queryByText("No journal entries yet")).toBeNull();

    handler = () => reply(200, pageOf([entry(1)]));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Entry 1")).toBeInTheDocument();
  });

  it("says so when signed out, with no retry that cannot work", async () => {
    handler = () => reply(401, { error: "Unauthorized", code: "unauthorized" });
    render(<JournalHistory questId={QUEST} initial={null} />);
    expect(await screen.findByText(/signed out/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  describe("Load more", () => {
    it("asks for the next 20 with the cursor, appends them in order, and ends at the last page", async () => {
      handler = () => reply(200, pageOf([entry(3), entry(4)], null));
      render(<JournalHistory questId={QUEST} initial={pageOf([entry(1), entry(2)], "CURSOR-1")} />);
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));

      expect(await screen.findByText("Entry 4")).toBeInTheDocument();
      expect(calls).toEqual([
        { url: `/api/quests/${QUEST}/journal?limit=20&cursor=CURSOR-1`, method: "GET", body: undefined },
      ]);
      expect(screen.getAllByRole("listitem").map((li) => li.textContent?.match(/Entry \d/)?.[0])).toEqual([
        "Entry 1",
        "Entry 2",
        "Entry 3",
        "Entry 4",
      ]);
      expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
      expect(screen.getByText("That is every entry.")).toBeInTheDocument();
    });

    it("never shows an entry twice when a page overlaps the last", async () => {
      handler = () => reply(200, pageOf([entry(2), entry(3)], "CURSOR-2"));
      render(<JournalHistory questId={QUEST} initial={pageOf([entry(1), entry(2)], "CURSOR-1")} />);
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      await screen.findByText("Entry 3");
      expect(screen.getAllByText("Entry 2")).toHaveLength(1);
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
      expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
    });

    it("keeps what is shown when loading more fails, and retries from the same cursor", async () => {
      render(<JournalHistory questId={QUEST} initial={pageOf([entry(1)], "CURSOR-1")} />);
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      expect(await screen.findByText("Could not load more entries.")).toBeInTheDocument();
      expect(screen.getByText("Entry 1")).toBeInTheDocument();

      handler = () => reply(200, pageOf([entry(2)]));
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("Entry 2")).toBeInTheDocument();
      expect(calls.map((c) => c.url)).toEqual([
        `/api/quests/${QUEST}/journal?limit=20&cursor=CURSOR-1`,
        `/api/quests/${QUEST}/journal?limit=20&cursor=CURSOR-1`,
      ]);
    });

    it("disables the button while a page is loading, so a double click asks once", async () => {
      let release!: (r: Response) => void;
      handler = () => new Promise<Response>((resolve) => (release = resolve));
      render(<JournalHistory questId={QUEST} initial={pageOf([entry(1)], "CURSOR-1")} />);
      fireEvent.click(screen.getByRole("button", { name: "Load more" }));
      const button = await screen.findByRole("button", { name: "Loading…" });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(calls).toHaveLength(1);
      release(reply(200, pageOf([entry(2)])));
      await screen.findByText("Entry 2");
    });
  });
});

describe("ResumeNote", () => {
  const point = (note: string | null, version: number) => ({ note, version, updatedAt: null as string | null });
  const field = () => screen.getByLabelText("Where to pick this up") as HTMLTextAreaElement;

  it("shows the current note", () => {
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Continue the caching analogy", 2)} />);
    expect(screen.getByText("Continue the caching analogy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("shows an empty state, and no Clear button, when there is no note", () => {
    render(<ResumeNote subquestId={SUBQUEST} initial={point(null, 0)} />);
    expect(screen.getByText("No resume note yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("loads the note when the page did not, and shows an error with Retry if that fails", async () => {
    render(<ResumeNote subquestId={SUBQUEST} />);
    expect(screen.getByText("Loading the resume note…")).toBeInTheDocument();
    expect(await screen.findByText("Could not load the resume note.")).toBeInTheDocument();
    expect(screen.queryByText("No resume note yet")).toBeNull();

    handler = () => reply(200, point("Back here", 1));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Back here")).toBeInTheDocument();
    expect(calls[0].url).toBe(`/api/subquests/${SUBQUEST}/resume-note`);
  });

  it("replaces the note with the version it read, and shows the result", async () => {
    handler = () => reply(200, point("A new instruction", 3));
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Old", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(field().value).toBe("Old");
    fireEvent.change(field(), { target: { value: "  A new instruction  " } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));

    expect(await screen.findByText("A new instruction", { selector: "p" })).toBeInTheDocument();
    expect(calls).toEqual([
      {
        url: `/api/subquests/${SUBQUEST}/resume-note`,
        method: "PUT",
        body: { note: "A new instruction", expectedVersion: 2 },
      },
    ]);
    expect(screen.queryByLabelText("Where to pick this up")).toBeNull();
  });

  it("refuses a blank draft without asking the server", async () => {
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Old", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.change(field(), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Write a note, or use Clear.");
    expect(calls).toEqual([]);
  });

  it("clears with no extra input, and shows the empty state", async () => {
    handler = () => reply(200, point(null, 3));
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Old", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(await screen.findByText("No resume note yet")).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ method: "PUT", body: { note: null, expectedVersion: 2 } });
  });

  it("keeps the old note and shows the error if a clear fails", async () => {
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Keep me", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Keep me")).toBeInTheDocument();
  });

  it.each([
    ["a server error", () => reply(500, { error: "Something went wrong", code: "server_error" })],
    ["a lost connection", () => new Error("offline")],
    ["a 404", () => reply(404, { error: "Not found.", code: "not_found" })],
    ["being signed out", () => reply(401, { error: "Unauthorized", code: "unauthorized" })],
    ["a 400", () => reply(400, { error: "Check the request.", code: "invalid" })],
  ])("keeps the typed note after %s, and a retry works", async (_label, answer) => {
    handler = () => answer();
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Old", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.change(field(), { target: { value: "Words I typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(field().value).toBe("Words I typed");
    expect(screen.getByRole("button", { name: "Replace" })).toBeEnabled();

    handler = () => reply(200, point("Words I typed", 3));
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Words I typed", { selector: "p" })).toBeInTheDocument();
  });

  it("on a conflict keeps the draft, and Reload current note takes the new version without discarding it", async () => {
    let current = point("Changed in another tab", 5);
    handler = (call) =>
      call.method === "PUT" && call.body.expectedVersion === 2
        ? reply(409, { error: "The resume note changed since you opened it.", code: "stale" })
        : call.method === "GET"
          ? reply(200, current)
          : reply(200, point(call.body.note, 6));
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Old", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.change(field(), { target: { value: "My draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));

    expect(await screen.findByText("The resume note changed since you opened it.")).toBeInTheDocument();
    expect(field().value).toBe("My draft");

    fireEvent.click(screen.getByRole("button", { name: "Reload current note" }));
    expect(await screen.findByText("Changed in another tab")).toBeInTheDocument();
    expect(field().value).toBe("My draft");

    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(screen.queryByLabelText("Where to pick this up")).toBeNull());
    expect(calls.filter((c) => c.method === "PUT").map((c) => c.body.expectedVersion)).toEqual([2, 5]);
    expect(screen.getByText("My draft", { selector: "p" })).toBeInTheDocument();
  });

  it("closes the editor without sending anything when cancelled", () => {
    render(<ResumeNote subquestId={SUBQUEST} initial={point("Old", 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.change(field(), { target: { value: "Abandoned" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Old")).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("shows the note as text, never as markup", () => {
    const { container } = render(<ResumeNote subquestId={SUBQUEST} initial={point("<b>bold</b>", 1)} />);
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("<b>bold</b>")).toBeInTheDocument();
  });
});
