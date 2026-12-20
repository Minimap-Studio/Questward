// @vitest-environment jsdom
// The quest list, the loader and the editor form, driven through fetch. What matters
// here is that no error path loses what the user typed.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import QuestEditor from "@/components/quests/QuestEditor";
import QuestEditorForm from "@/components/quests/QuestEditorForm";
import QuestList from "@/components/quests/QuestList";
import type { Quest, Stage } from "@/libs/quests/schema";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("react-hot-toast", () => ({ default: mocks.toast, toast: mocks.toast }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

type Call = { url: string; method: string; body: any };
let calls: Call[];
let handler: (call: Call) => Response | Error;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });


// The schema requires real UUIDs, as the database hands them out.
const uid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [T, N, V, OLD, C1, S1, S2, S3] = [1, 2, 3, 4, 5, 6, 7, 8].map(uid);

const SKILLS = [
  { id: S1, name: "Writing" },
  { id: S2, name: "Editing" },
];

const defaultHandler = (call: Call) => {
  if (call.url === "/api/skills" && call.method === "GET") return reply(200, SKILLS);
  return reply(500, { error: "Something went wrong" });
};

beforeEach(() => {
  calls = [];
  handler = defaultHandler;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const call = {
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const answer = handler(call);
      if (answer instanceof Error) throw answer;
      return answer;
    })
  );
  // Headless UI measures elements; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  mocks.replace.mockReset();
  mocks.toast.success.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const saveCalls = () => calls.filter((c) => c.method !== "GET");
const input = (label: string, index = 0) => screen.getAllByLabelText(label)[index] as HTMLInputElement;
const stageNames = () => screen.getAllByLabelText("Stage name").map((el) => (el as HTMLInputElement).value);

const QUEST: Quest = {
  id: "q1",
  title: "Operation Bill Nye",
  purpose: "Explain technology.",
  audience: "Everyone",
  deadline: "2031-02-03",
  revision: 4,
  updatedAt: "2026-12-20T10:00:00Z",
};

const stage = (id: string, name: string, extra: Partial<Stage> = {}): Stage => ({
  id,
  name,
  purpose: null,
  capabilities: null,
  suggestedPilot: null,
  position: 0,
  archivedAt: null,
  referenced: false,
  criteria: [],
  skillIds: [],
  ...extra,
});

const EDIT_STAGES = [
  stage(T, "Text", { position: 0, referenced: true, criteria: [{ id: C1, text: "Ships weekly" }], skillIds: [S1] }),
  stage(N, "Newsletter", { position: 1 }),
  stage(V, "Video", { position: 2 }),
  stage(OLD, "Old idea", { position: 3, archivedAt: "2026-12-19T10:00:00Z" }),
];

const renderEdit = (stages = EDIT_STAGES, quest = QUEST) =>
  render(<QuestEditorForm initial={{ quest, stages }} />);

/** Fills a new quest with the four Operation Bill Nye stages. */
function fillBillNye() {
  type(input("Title"), "Operation Bill Nye");
  type(input("Purpose"), "Explain technology.");
  type(input("Stage name"), "Text");
  for (const name of ["Newsletter", "Video", "Audio"]) {
    click("Add stage");
    type(input("Stage name", stageNames().length - 1), name);
  }
}

describe("new quest", () => {
  it("starts with one empty stage and loads the user's skills", async () => {
    render(<QuestEditorForm initial={null} />);

    expect(stageNames()).toEqual([""]);
    await waitFor(() => expect(screen.getAllByLabelText("Writing")).toHaveLength(1));
    expect(calls[0]).toMatchObject({ url: "/api/skills", method: "GET" });
  });

  it("creates Operation Bill Nye with its stages in order, then opens the editor", async () => {
    handler = (call) => (call.method === "POST" ? reply(201, { quest: { id: "new1" } }) : defaultHandler(call));
    render(<QuestEditorForm initial={null} />);
    fillBillNye();

    click("Save quest");

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/dashboard/quests/new1"));
    const [post] = saveCalls();
    expect(post).toMatchObject({ url: "/api/quests", method: "POST" });
    expect(post.body.stages.map((s: { name: string }) => s.name)).toEqual([
      "Text",
      "Newsletter",
      "Video",
      "Audio",
    ]);
    expect(post.body).not.toHaveProperty("revision");
    expect(post.body).not.toHaveProperty("archiveStageIds");
  });

  it("shows an error on each empty required field, keeps the rest, and focuses the first", async () => {
    render(<QuestEditorForm initial={null} />);
    type(input("Title"), "Keep me");
    type(input("Audience (optional)"), "And me");

    click("Save quest");

    expect(saveCalls()).toEqual([]);
    expect(input("Title").value).toBe("Keep me");
    expect(input("Audience (optional)").value).toBe("And me");

    const purpose = input("Purpose");
    expect(purpose).toHaveAttribute("aria-invalid", "true");
    const message = document.getElementById(purpose.getAttribute("aria-describedby")!)!;
    expect(message).toHaveTextContent("This field is required.");
    expect(input("Title")).not.toHaveAttribute("aria-invalid");
    expect(input("Stage name")).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(purpose);
  });

  it("treats whitespace-only text as empty", () => {
    render(<QuestEditorForm initial={null} />);
    type(input("Title"), "   ");
    click("Save quest");
    expect(input("Title")).toHaveAttribute("aria-invalid", "true");
    expect(input("Title").value).toBe("   ");
  });

  it("clears a field's error as soon as it is edited", () => {
    render(<QuestEditorForm initial={null} />);
    click("Save quest");
    expect(input("Title")).toHaveAttribute("aria-invalid", "true");

    type(input("Title"), "Now filled");

    expect(input("Title")).not.toHaveAttribute("aria-invalid");
  });

  it("holds the limits", () => {
    render(<QuestEditorForm initial={null} />);
    type(input("Title"), "x".repeat(121));
    click("Save quest");
    expect(document.getElementById(input("Title").getAttribute("aria-describedby")!)).toHaveTextContent(
      "Use 120 characters or fewer."
    );
  });

  it("does not let a deadline be forced: it may be empty or any date, past included", async () => {
    handler = (call) => (call.method === "POST" ? reply(201, { quest: { id: N } }) : defaultHandler(call));
    render(<QuestEditorForm initial={null} />);
    fillBillNye();
    click("Save quest");
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0].body.deadline).toBe("");

    cleanup();
    calls = [];
    render(<QuestEditorForm initial={null} />);
    fillBillNye();
    type(input("Deadline (optional)"), "1999-12-31");
    click("Save quest");
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0].body.deadline).toBe("1999-12-31");
  });
});

describe("stages", () => {
  beforeEach(() => {
    render(<QuestEditorForm initial={null} />);
    fillBillNye();
  });

  it("have move buttons whose names include the stage, disabled at the ends", () => {
    expect(screen.getByRole("button", { name: "Move up Text" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move down Audio" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move up Newsletter" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move down Text" })).toBeEnabled();
  });

  it("reorder with the buttons alone, keep focus on the control, and announce it", () => {
    const down = screen.getByRole("button", { name: "Move down Text" });
    down.focus();
    fireEvent.click(down);

    expect(stageNames()).toEqual(["Newsletter", "Text", "Video", "Audio"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move down Text" }));
    expect(screen.getByRole("status")).toHaveTextContent("Text moved to position 2 of 4");

    fireEvent.click(screen.getByRole("button", { name: "Move up Audio" }));
    expect(stageNames()).toEqual(["Newsletter", "Text", "Audio", "Video"]);
  });

  it("focus the other button when a stage reaches an end", () => {
    fireEvent.click(screen.getByRole("button", { name: "Move up Audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Move up Audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Move up Audio" }));

    expect(stageNames()[0]).toBe("Audio");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move down Audio" }));
  });

  it("submit in the reordered sequence", async () => {
    handler = (call) => (call.method === "POST" ? reply(201, { quest: { id: N } }) : defaultHandler(call));
    fireEvent.click(screen.getByRole("button", { name: "Move up Audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Move down Text" }));

    click("Save quest");

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0].body.stages.map((s: { name: string }) => s.name)).toEqual([
      "Newsletter",
      "Text",
      "Audio",
      "Video",
    ]);
  });

  it("can be removed when they were never saved, but the last one stays", () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove stage Audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove stage Video" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove stage Newsletter" }));
    expect(stageNames()).toEqual(["Text"]);

    expect(screen.getByRole("button", { name: "Remove stage Text" })).toBeDisabled();
    expect(screen.getByText("A quest keeps at least one stage.")).toBeInTheDocument();
  });

  it("stop at twenty", () => {
    for (let i = 0; i < 16; i++) click("Add stage");
    expect(stageNames()).toHaveLength(20);
    expect(screen.getByRole("button", { name: "Add stage" })).toBeDisabled();
    // Sixteen renders of a form with twenty stages: slow when the machine is busy.
  }, 30_000);

  it("take readiness criteria that can be added, edited and removed", async () => {
    handler = (call) => (call.method === "POST" ? reply(201, { quest: { id: N } }) : defaultHandler(call));
    click("Add criterion to Text");
    click("Add criterion to Text");
    type(screen.getByLabelText("Criterion 1 of Text"), "Ships weekly");
    type(screen.getByLabelText("Criterion 2 of Text"), "Has readers");
    fireEvent.click(screen.getByRole("button", { name: "Remove criterion 1 of Text" }));

    click("Save quest");

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0].body.stages[0].criteria).toEqual([{ text: "Has readers" }]);
  });

  it("require text for a criterion that exists, and say which one", () => {
    click("Add criterion to Video");
    click("Save quest");

    const criterion = screen.getByLabelText("Criterion 1 of Video");
    expect(criterion).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById(criterion.getAttribute("aria-describedby")!)).toHaveTextContent(
      "This field is required."
    );
    expect(saveCalls()).toEqual([]);
  });

  it("link and unlink the user's skills", async () => {
    handler = (call) => (call.method === "POST" ? reply(201, { quest: { id: N } }) : defaultHandler(call));
    await waitFor(() => expect(screen.getAllByLabelText("Writing")).toHaveLength(4));
    fireEvent.click(screen.getAllByLabelText("Writing")[0]);
    fireEvent.click(screen.getAllByLabelText("Editing")[0]);
    fireEvent.click(screen.getAllByLabelText("Editing")[0]);

    click("Save quest");

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0].body.stages[0].skillIds).toEqual([S1]);
    expect(saveCalls()[0].body.stages[1].skillIds).toEqual([]);
  });

  it("add a new skill by name, link it, and do not save the quest on Enter", async () => {
    handler = (call) =>
      call.url === "/api/skills" && call.method === "POST"
        ? reply(201, { skill: { id: S3, name: "Filming" } })
        : defaultHandler(call);
    await waitFor(() => expect(screen.getAllByLabelText("Writing")).toHaveLength(4));

    const box = screen.getByLabelText("New skill for Video");
    type(box, "Filming");
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(screen.getAllByLabelText("Filming")).toHaveLength(4));
    expect(saveCalls().map((c) => c.url)).toEqual(["/api/skills"]);
    expect(calls.at(-1)!.body).toEqual({ name: "Filming" });
    expect(screen.getAllByLabelText("Filming")[2]).toBeChecked();
    expect(screen.getAllByLabelText("Filming")[0]).not.toBeChecked();
    expect(box).toHaveValue("");
  });

  it("keep the typed skill name and say why when it is refused", async () => {
    handler = (call) =>
      call.url === "/api/skills" && call.method === "POST"
        ? reply(400, { error: "Check the highlighted fields.", fieldErrors: { name: "Use 120 characters or fewer." } })
        : defaultHandler(call);
    const box = screen.getByLabelText("New skill for Text");
    type(box, "x".repeat(200));
    click("Add skill to Text");

    expect(await screen.findByText("Use 120 characters or fewer.")).toBeInTheDocument();
    expect(box).toHaveValue("x".repeat(200));
  });

  it("offer a retry when skills cannot be loaded", async () => {
    cleanup();
    handler = () => reply(500, { error: "Something went wrong" });
    render(<QuestEditorForm initial={null} />);

    expect((await screen.findAllByText("Could not load your skills."))[0]).toBeInTheDocument();
    handler = defaultHandler;
    fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);

    await waitFor(() => expect(screen.getAllByLabelText("Writing")).toHaveLength(1));
  });
});

describe("failed saves keep the input", () => {
  beforeEach(() => {
    render(<QuestEditorForm initial={null} />);
    fillBillNye();
  });

  const expectInputKept = () => {
    expect(input("Title").value).toBe("Operation Bill Nye");
    expect(stageNames()).toEqual(["Text", "Newsletter", "Video", "Audio"]);
    expect(screen.getByRole("button", { name: "Save quest" })).toBeEnabled();
  };

  it("shows server field errors under the field their path names", async () => {
    handler = (call) =>
      call.method === "POST"
        ? reply(400, {
            error: "Check the highlighted fields.",
            fieldErrors: { "stages.2.name": "That name is taken.", title: "Pick another title." },
          })
        : defaultHandler(call);

    click("Save quest");

    expect(await screen.findByText("That name is taken.")).toBeInTheDocument();
    const video = input("Stage name", 2);
    expect(video).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById(video.getAttribute("aria-describedby")!)).toHaveTextContent(
      "That name is taken."
    );
    expect(document.activeElement).toBe(input("Title"));
    expectInputKept();
  });

  it("explains a lost connection and saves on retry", async () => {
    handler = (call) => (call.method === "POST" ? new Error("offline") : defaultHandler(call));
    click("Save quest");

    expect(await screen.findByText("Could not reach the server. Your edits are still here.")).toBeInTheDocument();
    expectInputKept();

    handler = (call) => (call.method === "POST" ? reply(201, { quest: { id: N } }) : defaultHandler(call));
    click("Try again");

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/dashboard/quests/${N}`));
  });

  it("explains a server error and offers a retry", async () => {
    handler = (call) => (call.method === "POST" ? reply(500, { error: "Something went wrong" }) : defaultHandler(call));
    click("Save quest");

    expect(await screen.findByText("Something went wrong. Your edits are still here.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expectInputKept();
  });

  it("answers a 401 with a sign-in link that opens in a new tab", async () => {
    handler = (call) => (call.method === "POST" ? reply(401, { error: "Unauthorized" }) : defaultHandler(call));
    click("Save quest");

    const link = await screen.findByRole("link", { name: /Sign in/ });
    expect(link).toHaveAttribute("href", "/signin");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expectInputKept();
  });

  it("disables saving while a save is in flight", async () => {
    let finish: (r: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: string, init?: { method?: string }) =>
          new Promise<Response>((resolve) => {
            if (init?.method === "POST") finish = resolve;
            else resolve(reply(200, SKILLS));
          })
      )
    );

    click("Save quest");

    await waitFor(() => expect(screen.getByRole("button", { name: "Save quest" })).toBeDisabled());
    finish(reply(201, { quest: { id: N } }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
  });
});

describe("editing a saved quest", () => {
  it("shows the stored quest, the path in order, and archived stages apart and marked", () => {
    renderEdit();

    expect(input("Title").value).toBe("Operation Bill Nye");
    expect(input("Deadline (optional)").value).toBe("2031-02-03");
    expect(stageNames()).toEqual(["Text", "Newsletter", "Video"]);
    expect(screen.getByDisplayValue("Ships weekly")).toBeInTheDocument();

    const archived = screen.getByRole("heading", { name: "Archived stages" }).closest("section")!;
    expect(within(archived).getByText("Old idea")).toBeInTheDocument();
    expect(within(archived).getByText("Archived")).toBeInTheDocument();
    expect(within(archived).queryByRole("textbox")).toBeNull();
  });

  it("saves renames and reorders with the same ids and the revision it read", async () => {
    handler = (call) =>
      call.method === "PUT" ? reply(200, { quest: { ...QUEST, revision: 5 }, stages: EDIT_STAGES }) : defaultHandler(call);
    renderEdit();

    type(input("Stage name", 0), "Written word");
    fireEvent.click(screen.getByRole("button", { name: "Move down Written word" }));
    click("Save quest");

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    const [put] = saveCalls();
    expect(put).toMatchObject({ url: "/api/quests/q1", method: "PUT" });
    expect(put.body.revision).toBe(4);
    expect(put.body.stages.map((s: { id: string; name: string }) => [s.id, s.name])).toEqual([
      [N, "Newsletter"],
      [T, "Written word"],
      [V, "Video"],
    ]);
    expect(put.body.stages[1].criteria).toEqual([{ id: C1, text: "Ships weekly" }]);
    expect(put.body.archiveStageIds).toEqual([]);
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Quest saved"));
  });

  it("keeps the input and offers to reload when the revision is stale", async () => {
    handler = (call) =>
      call.method === "PUT"
        ? reply(409, { error: "This quest changed somewhere else.", code: "stale" })
        : call.url === "/api/quests/q1"
          ? reply(200, { quest: { ...QUEST, title: "Their title", revision: 5 }, stages: EDIT_STAGES })
          : defaultHandler(call);
    renderEdit();
    type(input("Title"), "My unsaved title");

    click("Save quest");

    expect(
      await screen.findByText("This quest changed somewhere else. Your edits are still here and have not been saved.")
    ).toBeInTheDocument();
    expect(input("Title").value).toBe("My unsaved title");

    click("Reload latest (discards your edits)");

    await waitFor(() => expect(input("Title").value).toBe("Their title"));
    expect(screen.queryByRole("alert")).toBeNull();

    // And the next save carries the new revision.
    handler = (call) => (call.method === "PUT" ? reply(200, { quest: QUEST, stages: EDIT_STAGES }) : defaultHandler(call));
    click("Save quest");
    await waitFor(() => expect(saveCalls().at(-1)!.body.revision).toBe(5));
  });

  describe("removing a stage", () => {
    it("offers only archival for a stage with recorded work, and applies it on save", async () => {
      handler = (call) =>
        call.method === "PUT"
          ? reply(200, {
              quest: { ...QUEST, revision: 5 },
              stages: [
                stage(N, "Newsletter", { position: 0 }),
                stage(V, "Video", { position: 1 }),
                stage(T, "Text", { position: 2, referenced: true, archivedAt: "2026-12-20T11:00:00Z" }),
              ],
            })
          : defaultHandler(call);
      renderEdit();
      expect(screen.queryByRole("button", { name: "Delete stage Text" })).toBeNull();

      click("Archive stage Text");
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("This stage has recorded work. Archive it to keep that history.")).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Archive stage" }));

      expect(screen.getByText(/will be archived when you save/)).toBeInTheDocument();
      expect(saveCalls()).toEqual([]);

      click("Save quest");

      await waitFor(() => expect(saveCalls()).toHaveLength(1));
      const { body } = saveCalls()[0];
      expect(body.archiveStageIds).toEqual([T]);
      expect(body.deleteStageIds).toEqual([]);
      expect(body.stages.map((s: { id: string }) => s.id)).toEqual([N, V]);

      const archived = (await screen.findByRole("heading", { name: "Archived stages" })).closest("section")!;
      expect(within(archived).getByText("Text")).toBeInTheDocument();
      expect(within(archived).getByText("Archived")).toBeInTheDocument();
    });

    it("changes nothing when the dialog is cancelled, and can undo a pending removal", async () => {
      renderEdit();

      click("Archive stage Text");
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(stageNames()).toEqual(["Text", "Newsletter", "Video"]);

      click("Archive stage Text");
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Archive stage" }));
      expect(stageNames()).toEqual(["Newsletter", "Video"]);
      click("Undo archiving Text");
      expect(stageNames()).toEqual(["Text", "Newsletter", "Video"]);
    });

    it("lets a stage with no recorded work be deleted, after confirming", async () => {
      handler = (call) =>
        call.method === "PUT" ? reply(200, { quest: QUEST, stages: EDIT_STAGES }) : defaultHandler(call);
      renderEdit();
      expect(screen.queryByRole("button", { name: "Archive stage Newsletter" })).toBeNull();

      click("Delete stage Newsletter");
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete stage" }));
      click("Save quest");

      await waitFor(() => expect(saveCalls()).toHaveLength(1));
      expect(saveCalls()[0].body.deleteStageIds).toEqual([N]);
      expect(saveCalls()[0].body.archiveStageIds).toEqual([]);
      expect(saveCalls()[0].body.stages.map((s: { id: string }) => s.id)).toEqual([T, V]);
    });

    it("keeps the input and offers archival when the delete turns out to be refused", async () => {
      handler = (call) =>
        call.method === "PUT" && call.body.deleteStageIds.length > 0
          ? reply(409, { error: "This stage has recorded work.", code: "referenced" })
          : call.method === "PUT"
            ? reply(200, { quest: QUEST, stages: EDIT_STAGES })
            : defaultHandler(call);
      renderEdit();
      type(input("Title"), "Still here");
      click("Delete stage Newsletter");
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete stage" }));

      click("Save quest");

      expect(await screen.findByText("This stage has recorded work. Archive it to keep that history.")).toBeInTheDocument();
      expect(input("Title").value).toBe("Still here");

      click("Archive instead");
      click("Save quest");

      await waitFor(() => expect(saveCalls()).toHaveLength(2));
      expect(saveCalls()[1].body.archiveStageIds).toEqual([N]);
      expect(saveCalls()[1].body.deleteStageIds).toEqual([]);
    });

    it("never takes the last stage on the path", () => {
      renderEdit([stage(T, "Text", { position: 0, referenced: true })]);
      expect(screen.getByRole("button", { name: "Archive stage Text" })).toBeDisabled();
    });

    it("counts a pending removal as leaving the path", async () => {
      renderEdit([stage("a", "A", { position: 0 }), stage("b", "B", { position: 1 })]);
      click("Delete stage A");
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete stage" }));

      expect(screen.getByRole("button", { name: "Delete stage B" })).toBeDisabled();
    });
  });

  it("explains a quest that no longer exists", async () => {
    handler = (call) => (call.method === "PUT" ? reply(404, { error: "Quest not found." }) : defaultHandler(call));
    renderEdit();
    click("Save quest");

    expect(await screen.findByText("This quest no longer exists.")).toBeInTheDocument();
    expect(input("Title").value).toBe("Operation Bill Nye");
  });
});

describe("the quest list", () => {
  it("shows a loading state, then the user's quests", async () => {
    handler = () =>
      reply(200, [
        { id: "q1", title: "Operation Bill Nye", purpose: "p", deadline: "2031-02-03", updatedAt: "x" },
        { id: "q2", title: "Learn to sail", purpose: "p", deadline: null, updatedAt: "x" },
      ]);
    render(<QuestList />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your quests");

    const link = await screen.findByRole("link", { name: /Operation Bill Nye/ });
    expect(link).toHaveAttribute("href", "/dashboard/quests/q1");
    expect(screen.getByRole("link", { name: /Learn to sail/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New quest" })).toHaveAttribute("href", "/dashboard/quests/new");
  });

  it("shows the empty state with a way to create one", async () => {
    handler = () => reply(200, []);
    render(<QuestList />);

    expect(await screen.findByText("No quests yet. Start with an ambition you care about.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New quest" })).toHaveAttribute("href", "/dashboard/quests/new");
  });

  it("shows a load error with a retry", async () => {
    handler = () => reply(500, { error: "Something went wrong" });
    render(<QuestList />);

    expect(await screen.findByText("Could not load your quests.")).toBeInTheDocument();
    handler = () => reply(200, []);
    click("Retry");

    expect(await screen.findByText(/No quests yet/)).toBeInTheDocument();
  });

  it("points a signed-out visitor at sign-in", async () => {
    handler = () => reply(401, { error: "Unauthorized" });
    render(<QuestList />);

    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
  });
});

describe("the editor page", () => {
  it("loads the quest into the form", async () => {
    handler = (call) =>
      call.url === "/api/skills" ? reply(200, SKILLS) : reply(200, { quest: QUEST, stages: EDIT_STAGES });
    render(<QuestEditor questId="q1" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading the quest");

    await waitFor(() => expect(input("Title").value).toBe("Operation Bill Nye"));
    expect(calls[0].url).toBe("/api/quests/q1");
  });

  it("says when the quest is not found, with a way back", async () => {
    handler = () => reply(404, { error: "Quest not found." });
    render(<QuestEditor questId="nope" />);

    expect(await screen.findByText(/Quest not found\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to your quests" })).toHaveAttribute("href", "/dashboard/quests");
  });

  it("shows a load error with a retry", async () => {
    handler = () => reply(500, { error: "Something went wrong" });
    render(<QuestEditor questId="q1" />);

    expect(await screen.findByText("Could not load this quest.")).toBeInTheDocument();
    handler = (call) => (call.url === "/api/skills" ? reply(200, SKILLS) : reply(200, { quest: QUEST, stages: EDIT_STAGES }));
    click("Retry");

    await waitFor(() => expect(input("Title").value).toBe("Operation Bill Nye"));
  });
});
