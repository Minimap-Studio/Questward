// @vitest-environment jsdom
// The stage's subquest list, the create form and the subquest page, driven through
// fetch. What matters here is that no error path loses what the user typed, that
// completing with pending milestones needs a confirmation and an explanation, and
// that a completed subquest is read-only.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import NewSubquestForm from "@/components/subquests/NewSubquestForm";
import StageSubquests from "@/components/subquests/StageSubquests";
import SubquestView from "@/components/subquests/SubquestView";
import type { Milestone, Subquest, SubquestDetail } from "@/libs/subquests/schema";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

type Call = { url: string; method: string; body: any };
let calls: Call[];
let handler: (call: Call) => Response | Error | Promise<Response>;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [QUEST, STAGE, SUB, M1, M2, M3] = [1, 2, 3, 4, 5, 6].map(id);
const BASE = `/api/quests/${QUEST}/stages/${STAGE}/subquests`;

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
  // Headless UI measures elements; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const click = (name: string | RegExp, scope: HTMLElement | Document = document) =>
  fireEvent.click(within(scope as HTMLElement).getByRole("button", { name }));
const writes = () => calls.filter((c) => c.method !== "GET");

const milestone = (milestoneId: string, position: number, extra: Partial<Milestone> = {}): Milestone => ({
  id: milestoneId,
  title: `Issue ${position + 1}`,
  outcomeStatement: `Issue ${position + 1} is sent`,
  position,
  status: "pending",
  completedAt: null,
  evidence: null,
  notes: null,
  ...extra,
});

const subquest = (extra: Partial<Subquest> = {}): Subquest => ({
  id: SUB,
  questId: QUEST,
  stageId: STAGE,
  title: "Newsletter pilot",
  intendedOutcome: "Three issues out",
  effort: "small",
  deadline: null,
  importance: null,
  status: "backlog",
  slot: null,
  createdAt: "2026-12-20T10:00:00Z",
  completedAt: null,
  completionEvidence: null,
  completionNotes: null,
  ...extra,
});

const DETAIL: SubquestDetail = {
  subquest: subquest(),
  milestones: [milestone(M1, 0), milestone(M2, 1), milestone(M3, 2)],
  decision: null,
};

const DONE: SubquestDetail = {
  subquest: subquest({
    status: "completed",
    completedAt: "2026-12-22T10:00:00Z",
    completionEvidence: "<b>Three</b> sent, see https://example.com/x",
    completionNotes: "Went well",
  }),
  milestones: [
    milestone(M1, 0, { status: "completed", completedAt: "2026-12-21T10:00:00Z", evidence: "Issue link" }),
    milestone(M2, 1),
    milestone(M3, 2),
  ],
  decision: { explanation: "Dropped issue three", pendingMilestoneIds: [M2, M3], createdAt: "2026-12-22T10:00:00Z" },
};

const renderView = async (detail: SubquestDetail = DETAIL) => {
  handler = (call) => (call.method === "GET" ? reply(200, detail) : reply(500, { error: "x", code: "server_error" }));
  render(<SubquestView questId={QUEST} stageId={STAGE} subquestId={SUB} />);
  await screen.findByRole("heading", { name: detail.subquest.title });
};

describe("the stage's subquests", () => {
  const stageHandler = (subquests: unknown[], stageExtra = {}) => (call: Call) => {
    if (call.url === `/api/quests/${QUEST}`) {
      return reply(200, {
        quest: { id: QUEST, title: "Operation Bill Nye" },
        stages: [{ id: STAGE, name: "Newsletter", archivedAt: null, ...stageExtra }],
      });
    }
    if (call.url === BASE && call.method === "GET") return reply(200, { subquests });
    return reply(500, { error: "x", code: "server_error" });
  };

  it("shows the empty state and a New subquest button", async () => {
    handler = stageHandler([]);
    render(<StageSubquests questId={QUEST} stageId={STAGE} />);

    expect(await screen.findByText("No subquests in this stage yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New subquest" })).toBeInTheDocument();
  });

  it("lists subquests as links with their milestone progress", async () => {
    handler = stageHandler([{ ...subquest(), milestoneCount: 3, completedMilestoneCount: 1 }]);
    render(<StageSubquests questId={QUEST} stageId={STAGE} />);

    const link = await screen.findByRole("link", { name: "Newsletter pilot" });
    expect(link).toHaveAttribute("href", `/dashboard/quests/${QUEST}/stages/${STAGE}/subquests/${SUB}`);
    expect(screen.getByText("1 of 3 milestones complete")).toBeInTheDocument();
  });

  it("offers no new subquest in an archived stage", async () => {
    handler = stageHandler([], { archivedAt: "2026-12-19T10:00:00Z" });
    render(<StageSubquests questId={QUEST} stageId={STAGE} />);

    await screen.findByText("No subquests in this stage yet.");
    expect(screen.queryByRole("button", { name: "New subquest" })).toBeNull();
  });

  it("says not found for a stage the quest does not have", async () => {
    handler = (call) =>
      call.url === `/api/quests/${QUEST}`
        ? reply(200, { quest: { id: QUEST }, stages: [] })
        : reply(404, { error: "Not found.", code: "not_found" });
    render(<StageSubquests questId={QUEST} stageId={STAGE} />);

    expect(await screen.findByText(/Stage not found/)).toBeInTheDocument();
  });

  it("offers Retry when loading fails", async () => {
    render(<StageSubquests questId={QUEST} stageId={STAGE} />);

    await screen.findByText("Could not load the subquests.");
    handler = stageHandler([]);
    click("Retry");
    expect(await screen.findByText("No subquests in this stage yet.")).toBeInTheDocument();
  });

  it("saves a new subquest and shows it in the list", async () => {
    let saved = false;
    handler = (call) => {
      if (call.method === "POST") {
        saved = true;
        return reply(201, DETAIL);
      }
      return stageHandler(saved ? [{ ...subquest(), milestoneCount: 3, completedMilestoneCount: 0 }] : [])(call);
    };
    render(<StageSubquests questId={QUEST} stageId={STAGE} />);
    await screen.findByText("No subquests in this stage yet.");

    click("New subquest");
    type(screen.getByLabelText("Title", { selector: "#new-subquest-title" }), "Newsletter pilot");
    type(screen.getByLabelText("Intended outcome"), "Three issues out");
    const row = screen.getByRole("group", { name: "Milestone 1" });
    type(within(row).getByLabelText("Title"), "Issue 1");
    type(within(row).getByLabelText("Outcome statement"), "First issue is sent");
    click("Save subquest");

    expect(await screen.findByRole("link", { name: "Newsletter pilot" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save subquest" })).toBeNull();
  });
});

describe("the new subquest form", () => {
  const renderForm = (onCreated = vi.fn()) => {
    render(<NewSubquestForm questId={QUEST} stageId={STAGE} onCreated={onCreated} onCancel={() => {}} />);
    type(screen.getByLabelText("Title", { selector: "#new-subquest-title" }), "Newsletter pilot");
    type(screen.getByLabelText("Intended outcome"), "Three issues out");
    type(screen.getByLabelText("Effort"), "medium");
    type(screen.getByLabelText("Deadline"), "2020-01-31");
    type(screen.getByLabelText("Importance"), "high");
    const row = screen.getByRole("group", { name: "Milestone 1" });
    type(within(row).getByLabelText("Title"), "Issue 1");
    type(within(row).getByLabelText("Outcome statement"), "First issue is sent");
    return onCreated;
  };

  it("sends the fields and milestones in the entered order", async () => {
    const onCreated = renderForm();
    click("Add milestone row");
    const second = screen.getByRole("group", { name: "Milestone 2" });
    type(within(second).getByLabelText("Title"), "Issue 2");
    type(within(second).getByLabelText("Outcome statement"), "Second issue is sent");
    handler = () => reply(201, DETAIL);

    click("Save subquest");

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(DETAIL));
    expect(writes()).toEqual([
      {
        url: BASE,
        method: "POST",
        body: {
          title: "Newsletter pilot",
          intendedOutcome: "Three issues out",
          effort: "medium",
          deadline: "2020-01-31",
          importance: "high",
          milestones: [
            { title: "Issue 1", outcomeStatement: "First issue is sent" },
            { title: "Issue 2", outcomeStatement: "Second issue is sent" },
          ],
        },
      },
    ]);
  });

  it("moves, adds and removes milestone rows", () => {
    renderForm();
    click("Add milestone row");
    type(within(screen.getByRole("group", { name: "Milestone 2" })).getByLabelText("Title"), "Second");

    click("Move milestone 2 up");
    expect((within(screen.getByRole("group", { name: "Milestone 1" })).getByLabelText("Title") as HTMLInputElement).value).toBe("Second");
    expect(screen.getByRole("button", { name: "Move milestone 1 up" })).toBeDisabled();

    click("Remove milestone 1");
    expect((within(screen.getByRole("group", { name: "Milestone 1" })).getByLabelText("Title") as HTMLInputElement).value).toBe("Issue 1");
    expect(screen.getByRole("button", { name: "Remove milestone 1" })).toBeDisabled();
  });

  it("keeps everything typed and shows an error when the save fails", async () => {
    renderForm();
    handler = () => reply(500, { error: "Something went wrong", code: "server_error" });

    click("Save subquest");

    expect(await screen.findByText(/Something went wrong\. Your input is still here/)).toBeInTheDocument();
    expect((screen.getByLabelText("Title", { selector: "#new-subquest-title" }) as HTMLInputElement).value).toBe("Newsletter pilot");
    expect((screen.getByLabelText("Intended outcome") as HTMLTextAreaElement).value).toBe("Three issues out");
    expect((screen.getByLabelText("Effort") as HTMLSelectElement).value).toBe("medium");
    expect((screen.getByLabelText("Deadline") as HTMLInputElement).value).toBe("2020-01-31");
    expect((within(screen.getByRole("group", { name: "Milestone 1" })).getByLabelText("Outcome statement") as HTMLTextAreaElement).value).toBe("First issue is sent");
    expect(screen.getByRole("button", { name: "Save subquest" })).toBeEnabled();
  });

  it("keeps the input when the network fails or the session ended", async () => {
    renderForm();
    handler = () => new Error("offline");
    click("Save subquest");
    expect(await screen.findByText(/Could not reach the server/)).toBeInTheDocument();

    handler = () => reply(401, { error: "Unauthorized", code: "unauthorized" });
    click("Save subquest");
    expect(await screen.findByText(/You are signed out/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Sign in/ })).toBeInTheDocument();
    expect((screen.getByLabelText("Title", { selector: "#new-subquest-title" }) as HTMLInputElement).value).toBe("Newsletter pilot");
  });

  it("shows field errors without sending anything", () => {
    renderForm();
    type(screen.getByLabelText("Title", { selector: "#new-subquest-title" }), "   ");
    type(within(screen.getByRole("group", { name: "Milestone 1" })).getByLabelText("Outcome statement"), "");

    click("Save subquest");

    expect(calls).toEqual([]);
    expect(screen.getByLabelText("Title", { selector: "#new-subquest-title" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText("This field is required.")).toHaveLength(2);
  });

  it("disables Save subquest while it is submitting, and sends once", async () => {
    renderForm();
    let finish: (r: Response) => void = () => {};
    handler = () => new Promise<Response>((resolve) => (finish = resolve));

    click("Save subquest");
    const button = await screen.findByRole("button", { name: "Save subquest" });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest("form") as HTMLFormElement);
    expect(writes()).toHaveLength(1);

    await act(async () => finish(reply(201, DETAIL)));
  });
});

describe("the subquest page", () => {
  it("shows the milestones in order with the actions", async () => {
    await renderView();

    const items = screen.getAllByRole("listitem").filter((li) => li.getAttribute("aria-label")?.startsWith("Milestone"));
    expect(items.map((li) => li.getAttribute("aria-label"))).toEqual([
      "Milestone 1: Issue 1",
      "Milestone 2: Issue 2",
      "Milestone 3: Issue 3",
    ]);
    expect(screen.getByRole("button", { name: "Complete subquest" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add milestone" })).toBeInTheDocument();
  });

  it("says not found, and offers sign-in or Retry", async () => {
    handler = () => reply(404, { error: "Not found.", code: "not_found" });
    render(<SubquestView questId={QUEST} stageId={STAGE} subquestId={SUB} />);
    expect(await screen.findByText(/Subquest not found/)).toBeInTheDocument();
    cleanup();

    handler = () => reply(500, { error: "x", code: "server_error" });
    render(<SubquestView questId={QUEST} stageId={STAGE} subquestId={SUB} />);
    await screen.findByText("Could not load this subquest.");
    handler = () => reply(200, DETAIL);
    click("Retry");
    expect(await screen.findByRole("heading", { name: "Newsletter pilot" })).toBeInTheDocument();
  });

  describe("completing a milestone", () => {
    const open = (title: string) => {
      click(`Complete milestone: ${title}`);
      return screen.getByRole("form", { name: `Complete milestone: ${title}` });
    };

    it("sends evidence and notes, and shows the milestone completed", async () => {
      await renderView();
      const form = open("Issue 1");
      type(within(form).getByLabelText("Evidence (optional)"), "Link to issue 1");
      type(within(form).getByLabelText("Notes (optional)"), "Good");
      handler = () =>
        reply(200, {
          milestone: milestone(M1, 0, { status: "completed", completedAt: "2026-12-21T10:00:00Z", evidence: "Link to issue 1", notes: "Good" }),
        });

      click("Complete milestone", form);

      // The open form's textarea holds the same text, so wait for the form to go.
      await screen.findByText(/^Completed /);
      expect(screen.getByText("Link to issue 1")).toBeInTheDocument();
      expect(writes()).toEqual([
        { url: `${BASE}/${SUB}/milestones/${M1}/complete`, method: "POST", body: { evidence: "Link to issue 1", notes: "Good" } },
      ]);
      expect(screen.getByRole("button", { name: "Complete subquest" })).toBeInTheDocument();
    });

    it("keeps the input and shows an error when it fails", async () => {
      await renderView();
      const form = open("Issue 1");
      type(within(form).getByLabelText("Evidence (optional)"), "Link to issue 1");
      handler = () => reply(500, { error: "Something went wrong", code: "server_error" });

      click("Complete milestone", form);

      expect(await within(form).findByRole("alert")).toHaveTextContent("Your input is still here");
      expect((within(form).getByLabelText("Evidence (optional)") as HTMLTextAreaElement).value).toBe("Link to issue 1");
      expect(within(form).getByRole("button", { name: "Complete milestone" })).toBeEnabled();
    });
  });

  describe("adding a milestone", () => {
    const fill = () => {
      const form = screen.getByRole("form", { name: "Add milestone" });
      type(within(form).getByLabelText("Title"), "Issue 4");
      type(within(form).getByLabelText("Outcome statement"), "Fourth issue is sent");
      return form;
    };

    it("appends it and clears the form", async () => {
      await renderView();
      const form = fill();
      handler = () => reply(201, { milestone: milestone(id(7), 3, { title: "Issue 4" }) });

      click("Add milestone", form);

      expect(await screen.findByRole("heading", { name: "Issue 4" })).toBeInTheDocument();
      expect((within(form).getByLabelText("Title") as HTMLInputElement).value).toBe("");
    });

    it("keeps the input when it fails", async () => {
      await renderView();
      const form = fill();

      click("Add milestone", form);

      expect(await within(form).findByRole("alert")).toBeInTheDocument();
      expect((within(form).getByLabelText("Title") as HTMLInputElement).value).toBe("Issue 4");
    });
  });

  describe("completing the subquest", () => {
    const fillCompletion = () => {
      const form = screen.getByRole("form", { name: "Complete subquest" });
      type(within(form).getByLabelText("Evidence (optional)"), "Two sent");
      type(within(form).getByLabelText("Notes (optional)"), "Slow start");
      return form;
    };

    const pendingReply = () =>
      reply(409, {
        error: "Some milestones are not complete.",
        code: "incomplete_milestones",
        pendingMilestones: [
          { id: M2, title: "Issue 2" },
          { id: M3, title: "Issue 3" },
        ],
      });

    it("completes at once when nothing is pending, without a dialog", async () => {
      await renderView({ ...DETAIL, milestones: DETAIL.milestones.map((m) => ({ ...m, status: "completed" as const })) });
      const form = fillCompletion();
      handler = () => reply(200, { ...DONE, decision: null });

      click("Complete subquest", form);

      expect(await screen.findByRole("heading", { name: "Completed" })).toBeInTheDocument();
      expect(writes()[0].body).toEqual({ evidence: "Two sent", notes: "Slow start" });
      expect(screen.queryByText("Some milestones are not complete")).toBeNull();
    });

    it("lists the pending milestones and changes nothing until confirmed", async () => {
      await renderView();
      const form = fillCompletion();
      handler = pendingReply;

      click("Complete subquest", form);

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Some milestones are not complete")).toBeInTheDocument();
      expect(within(dialog).getByText("They will stay pending. Why are you completing this subquest now?")).toBeInTheDocument();
      expect(within(dialog).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Issue 2", "Issue 3"]);
      expect(within(dialog).getByRole("button", { name: "Complete anyway" })).toBeInTheDocument();
      expect(writes()).toHaveLength(1);
      expect(screen.queryByRole("heading", { name: "Completed" })).toBeNull();
    });

    it("needs an explanation before it sends anything more", async () => {
      await renderView();
      handler = pendingReply;
      click("Complete subquest", fillCompletion());
      const dialog = await screen.findByRole("dialog");

      type(within(dialog).getByLabelText("Explanation"), "   ");
      click("Complete anyway", dialog);

      expect(await within(dialog).findByText("Explain why you are completing this subquest now.")).toBeInTheDocument();
      expect(writes()).toHaveLength(1);
    });

    it("completes anyway with the explanation and the pending ids, then shows it read-only", async () => {
      await renderView();
      handler = pendingReply;
      click("Complete subquest", fillCompletion());
      const dialog = await screen.findByRole("dialog");
      type(within(dialog).getByLabelText("Explanation"), "Dropped issue three");
      handler = () => reply(200, DONE);

      click("Complete anyway", dialog);

      expect(await screen.findByRole("heading", { name: "Completed" })).toBeInTheDocument();
      expect(writes()[1].body).toEqual({
        evidence: "Two sent",
        notes: "Slow start",
        confirmIncomplete: true,
        explanation: "Dropped issue three",
        acknowledgedPendingIds: [M2, M3],
      });
      expect(screen.getByText("Dropped issue three")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("keeps the dialog and the explanation when the confirmed call fails", async () => {
      await renderView();
      handler = pendingReply;
      click("Complete subquest", fillCompletion());
      const dialog = await screen.findByRole("dialog");
      type(within(dialog).getByLabelText("Explanation"), "Dropped issue three");
      handler = () => reply(500, { error: "Something went wrong", code: "server_error" });

      click("Complete anyway", dialog);

      expect(await within(dialog).findByText(/Your input is still here/)).toBeInTheDocument();
      expect((within(dialog).getByLabelText("Explanation") as HTMLTextAreaElement).value).toBe("Dropped issue three");
      expect(within(dialog).getByRole("button", { name: "Complete anyway" })).toBeEnabled();
    });

    it("keeps evidence and notes and shows an error when completion fails", async () => {
      await renderView();
      const form = fillCompletion();
      handler = () => reply(500, { error: "Something went wrong", code: "server_error" });

      click("Complete subquest", form);

      expect(await within(form).findByRole("alert")).toHaveTextContent("Your input is still here");
      expect((within(form).getByLabelText("Evidence (optional)") as HTMLTextAreaElement).value).toBe("Two sent");
      expect((within(form).getByLabelText("Notes (optional)") as HTMLTextAreaElement).value).toBe("Slow start");
      expect(within(form).getByRole("button", { name: "Complete subquest" })).toBeEnabled();
    });

    it("refetches and keeps the input on a stale 409, closing the dialog", async () => {
      await renderView();
      handler = pendingReply;
      const form = fillCompletion();
      click("Complete subquest", form);
      const dialog = await screen.findByRole("dialog");
      type(within(dialog).getByLabelText("Explanation"), "Why");
      const fresh = { ...DETAIL, milestones: [milestone(M1, 0, { status: "completed", completedAt: "2026-12-21T10:00:00Z" }), milestone(M2, 1), milestone(M3, 2)] };
      handler = (call) =>
        call.method === "GET"
          ? reply(200, fresh)
          : reply(409, { error: "This subquest changed somewhere else. Your input is still here and has not been saved.", code: "stale" });

      click("Complete anyway", dialog);

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await screen.findByText(/The latest is shown/)).toBeInTheDocument();
      expect(calls.at(-1)).toMatchObject({ method: "GET" });
      expect((within(form).getByLabelText("Evidence (optional)") as HTMLTextAreaElement).value).toBe("Two sent");
    });

    it("disables Complete subquest while submitting and sends once", async () => {
      await renderView();
      const form = fillCompletion();
      let finish: (r: Response) => void = () => {};
      handler = () => new Promise<Response>((resolve) => (finish = resolve));

      click("Complete subquest", form);
      const button = await within(form).findByRole("button", { name: "Complete subquest" });
      expect(button).toBeDisabled();
      fireEvent.submit(form);
      expect(writes()).toHaveLength(1);

      await act(async () => finish(reply(200, { ...DONE, decision: null })));
    });
  });

  describe("a completed subquest", () => {
    it("is read-only: no forms, no buttons that change it", async () => {
      await renderView(DONE);

      expect(screen.queryByRole("button", { name: /Complete/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Add milestone" })).toBeNull();
      expect(screen.queryByRole("form")).toBeNull();
      expect(screen.queryByLabelText("Evidence (optional)")).toBeNull();
    });

    it("shows time, evidence, notes and the explanation, and leaves milestones pending", async () => {
      await renderView(DONE);

      expect(screen.getByText("Went well")).toBeInTheDocument();
      expect(screen.getByText("Dropped issue three")).toBeInTheDocument();
      expect(screen.getByText("Issue link")).toBeInTheDocument();
      expect(screen.getByText(/Completed with 2 milestones still pending/)).toBeInTheDocument();
      expect(screen.getAllByText("pending")).toHaveLength(2);
    });

    it("shows evidence as plain text, never as markup or a link", async () => {
      await renderView(DONE);

      expect(screen.getByText("<b>Three</b> sent, see https://example.com/x")).toBeInTheDocument();
      expect(document.querySelector("b")).toBeNull();
      expect(screen.queryByRole("link", { name: /example\.com/ })).toBeNull();
    });
  });
});
