// @vitest-environment jsdom
// The journal capture form and entry list, driven through fetch. What matters:
// one request per submit, a stable request id for an unchanged retry and a new one
// after an edit, no error path loses what the user typed, everything clears when
// the session ends or changes, and nothing is written to web storage.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import JournalCaptureForm, { type CaptureQuest } from "@/components/JournalCaptureForm";
import JournalEntryList from "@/components/JournalEntryList";
import type { JournalEntry } from "@/libs/journal/schema";

const refresh = vi.fn();
const toastSuccess = vi.fn();
let authListener: ((event: string, session: { user: { id: string } } | null) => void) | null;
const unsubscribe = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("react-hot-toast", () => ({ default: { success: (m: string) => toastSuccess(m) } }));
vi.mock("@/libs/supabase/client", () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: (cb: typeof authListener) => {
        authListener = cb;
        return { data: { subscription: { unsubscribe } } };
      },
    },
  }),
}));

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [Q1, Q2, S1, S2, SUB1, SUB2, M1] = [1, 2, 3, 4, 5, 6, 7].map(id);

const quests: CaptureQuest[] = [
  {
    id: Q1,
    title: "Write a book",
    stages: [
      { id: S1, title: "Drafting" },
      { id: S2, title: "Editing" },
    ],
    subquests: [
      { id: SUB1, stageId: S1, title: "Chapter one" },
      { id: SUB2, stageId: S2, title: "Copy edit" },
    ],
    milestones: [{ id: M1, subquestId: SUB1, title: "First page" }],
  },
  { id: Q2, title: "Learn Rust", stages: [], subquests: [], milestones: [] },
];

type Call = { url: string; method: string; body: any };
let calls: Call[];
let handler: (call: Call) => Response | Error | Promise<Response>;
let uuidCounter: number;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  calls = [];
  authListener = null;
  uuidCounter = 100;
  handler = () => reply(500, { error: "Something went wrong" });
  refresh.mockClear();
  toastSuccess.mockClear();
  unsubscribe.mockClear();
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => id(uuidCounter++) as `${string}-${string}-${string}-${string}-${string}`);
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: /save entry|saving/i }));
const form = () => screen.getByRole("button", { name: /save entry|saving/i }).closest("form")!;

function fillRequired() {
  type("Quest", Q1);
  type("Type", "artifact");
  type("What happened", "Published the post");
}

const saved = { entry: { id: id(900) } };

describe("JournalCaptureForm", () => {
  it("shows every field and button label, and only the types a person can choose", () => {
    render(<JournalCaptureForm quests={quests} />);
    for (const label of [
      "Quest",
      "Type",
      "When",
      "What happened",
      "Stage",
      "Subquest",
      "Milestone",
      "Work link",
      "Link status",
      "My contribution",
      "Result",
      "Lesson",
      "Resume note",
    ]) {
      expect(field(label)).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Save entry" })).toBeInTheDocument();

    const options = within(field("Type")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual([
      "Choose a type",
      "Practice",
      "Artifact",
      "Feedback",
      "Reflection / discovery",
      "Milestone",
    ]);
    expect(screen.queryByText(/cycle|routine/i)).toBeNull();
  });

  it("fills in When with the current time after mount, in the browser's zone", async () => {
    render(<JournalCaptureForm quests={quests} />);
    await waitFor(() => expect(field("When").value).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/));
  });

  it("shows a way to create a quest when there are none", () => {
    render(<JournalCaptureForm quests={[]} />);
    const link = screen.getByRole("link", { name: "Create a quest first" });
    expect(link).toHaveAttribute("href", "/dashboard/quests");
    expect(screen.queryByRole("button", { name: "Save entry" })).toBeNull();
  });

  it("preselects the quest, stage, subquest and milestone it is given, but not the type", () => {
    render(
      <JournalCaptureForm
        quests={quests}
        preselection={{ questId: Q1, stageId: S1, subquestId: SUB1, milestoneId: M1 }}
      />
    );
    expect(field("Quest")).toHaveValue(Q1);
    expect(field("Stage")).toHaveValue(S1);
    expect(field("Subquest")).toHaveValue(SUB1);
    expect(field("Milestone")).toHaveValue(M1);
    expect(field("Type")).toHaveValue("");
  });

  it("clears stage, subquest and milestone when the quest changes", () => {
    render(
      <JournalCaptureForm
        quests={quests}
        preselection={{ questId: Q1, stageId: S1, subquestId: SUB1, milestoneId: M1 }}
      />
    );
    type("Quest", Q2);
    expect(field("Stage")).toHaveValue("");
    expect(field("Subquest")).toHaveValue("");
    expect(field("Milestone")).toHaveValue("");
  });

  it("sends one request for a double submit", async () => {
    let finish: (r: Response) => void = () => {};
    handler = () => new Promise<Response>((resolve) => (finish = resolve));
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();

    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(calls).toHaveLength(1);
    expect(screen.getByRole("button", { name: /saving/i })).toBeDisabled();

    await act(async () => finish(reply(201, saved)));
    expect(calls).toHaveLength(1);
  });

  it("sends the trimmed-by-server fields, with an offset on the time and no owner", async () => {
    handler = () => reply(201, saved);
    render(<JournalCaptureForm quests={quests} />);
    await waitFor(() => expect(field("When").value).not.toBe(""));
    fillRequired();
    type("Work link", "https://example.com/post");
    type("Link status", "published");
    type("Lesson", "Ship smaller");
    save();
    await waitFor(() => expect(calls).toHaveLength(1));

    const { body, url, method } = calls[0];
    expect([url, method]).toEqual(["/api/journal", "POST"]);
    expect(body).toMatchObject({
      questId: Q1,
      entryType: "artifact",
      body: "Published the post",
      workUrl: "https://example.com/post",
      workStatus: "published",
      lesson: "Ship smaller",
    });
    expect(body.occurredAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect(JSON.stringify(body)).not.toMatch(/owner|author/i);
  });

  it("on success shows a toast, resets the form, refreshes, and uses a new id next time", async () => {
    handler = () => reply(201, saved);
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    save();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Entry saved"));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(field("What happened")).toHaveValue("");
    expect(field("Quest")).toHaveValue("");

    fillRequired();
    save();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.clientRequestId).not.toBe(calls[0].body.clientRequestId);
  });

  it("reuses the request id for an unchanged retry after a network error, and renews it after an edit", async () => {
    handler = () => new TypeError("Failed to fetch");
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(/try again/i);
    expect(field("What happened")).toHaveValue("Published the post");

    save();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.clientRequestId).toBe(calls[0].body.clientRequestId);

    await screen.findByRole("alert");
    type("Lesson", "An edit");
    save();
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].body.clientRequestId).not.toBe(calls[1].body.clientRequestId);
    expect(calls[2].body.lesson).toBe("An edit");
  });

  it("keeps every value and shows a retryable message on 500", async () => {
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    type("Lesson", "Keep me");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(/still here/i);
    expect(field("Lesson")).toHaveValue("Keep me");
    expect(field("What happened")).toHaveValue("Published the post");
    expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled();
  });

  it("keeps every value on 401 and links to sign-in in a new tab", async () => {
    handler = () => reply(401, { error: "Unauthorized" });
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    save();
    const link = await screen.findByRole("link", { name: /sign in/i });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("href", "/signin");
    expect(field("What happened")).toHaveValue("Published the post");
  });

  it("shows each 400 message at its field, links it for screen readers, focuses the first, keeps values", async () => {
    handler = () =>
      reply(400, {
        error: "Check the highlighted fields.",
        fields: { body: "This field is required.", workUrl: "Use a link that starts with http:// or https://." },
      });
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    type("Work link", "ftp://nope");
    save();

    const bodyMessage = await screen.findByText("This field is required.");
    expect(field("What happened")).toHaveAttribute("aria-invalid", "true");
    expect(field("What happened").getAttribute("aria-describedby")).toBe(bodyMessage.id);
    expect(field("Work link").getAttribute("aria-describedby")).toBe(
      screen.getByText(/starts with http/).id
    );
    expect(document.activeElement).toBe(field("What happened"));
    expect(field("Work link")).toHaveValue("ftp://nope");
    expect(field("Quest")).toHaveValue(Q1);
    expect(field("Type")).toHaveValue("artifact");
  });

  it("shows a 400 for a link under the wrong parent at that field", async () => {
    handler = () =>
      reply(400, { error: "x", fields: { milestoneId: "This milestone is not part of the chosen quest." } });
    render(<JournalCaptureForm quests={quests} preselection={{ questId: Q1, milestoneId: M1 }} />);
    type("Type", "practice");
    type("What happened", "Did it");
    save();
    const message = await screen.findByText(/milestone is not part/);
    expect(field("Milestone").getAttribute("aria-describedby")).toBe(message.id);
    expect(field("Milestone")).toHaveValue(M1);
  });

  it("clears the message of a field when it is edited", async () => {
    handler = () => reply(400, { error: "x", fields: { body: "This field is required." } });
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    save();
    await screen.findByText("This field is required.");
    type("What happened", "More");
    expect(screen.queryByText("This field is required.")).toBeNull();
  });

  it("clears every field when the user signs out", async () => {
    render(<JournalCaptureForm quests={quests} preselection={{ questId: Q1 }} />);
    fillRequired();
    type("Lesson", "Secret lesson");
    act(() => authListener!("SIGNED_IN", { user: { id: "u1" } }));
    expect(field("Lesson")).toHaveValue("Secret lesson");

    act(() => authListener!("SIGNED_OUT", null));
    expect(field("Quest")).toHaveValue("");
    expect(field("Type")).toHaveValue("");
    expect(field("What happened")).toHaveValue("");
    expect(field("Lesson")).toHaveValue("");
  });

  it("clears every field when a different user signs in, but not for the same user", () => {
    render(<JournalCaptureForm quests={quests} />);
    act(() => authListener!("INITIAL_SESSION", { user: { id: "u1" } }));
    fillRequired();
    act(() => authListener!("TOKEN_REFRESHED", { user: { id: "u1" } }));
    expect(field("What happened")).toHaveValue("Published the post");

    act(() => authListener!("SIGNED_IN", { user: { id: "u2" } }));
    expect(field("What happened")).toHaveValue("");
    expect(field("Quest")).toHaveValue("");
  });

  it("drops the answer to a request that was in flight when the session ended", async () => {
    let finish: (r: Response) => void = () => {};
    handler = () => new Promise<Response>((resolve) => (finish = resolve));
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    save();
    act(() => authListener!("SIGNED_OUT", null));
    await act(async () => finish(reply(201, saved)));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled();
  });

  it("stops listening when it unmounts", () => {
    const { unmount } = render(<JournalCaptureForm quests={quests} />);
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("writes nothing to web storage, cookies or the URL", async () => {
    const local = vi.spyOn(Storage.prototype, "setItem");
    const cookie = vi.spyOn(document, "cookie", "set");
    const before = window.location.href;
    render(<JournalCaptureForm quests={quests} />);
    fillRequired();
    type("Lesson", "Private");
    save();
    await screen.findByRole("alert");
    expect(local).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(window.location.href).toBe(before);
  });
});

const entry = (over: Partial<JournalEntry> = {}): JournalEntry => ({
  id: id(500),
  questId: Q1,
  stageId: null,
  subquestId: null,
  milestoneId: null,
  entryType: "practice",
  origin: "manual",
  occurredAt: "2026-12-20T10:05:00.000Z",
  createdAt: "2026-12-20T10:06:00.000Z",
  body: "Did the thing",
  workUrl: null,
  workStatus: null,
  contribution: null,
  result: null,
  lesson: null,
  resumeNote: null,
  routineId: null,
  practiceKind: null,
  actualMinutes: null,
  ...over,
});

describe("JournalEntryList", () => {
  const titles = { [Q1]: "Write a book" };

  it("shows an empty state", () => {
    render(<JournalEntryList entries={[]} questTitles={titles} />);
    expect(screen.getByText(/no entries yet/i)).toBeInTheDocument();
  });

  it("labels an entry without a link 'Self-reported' and one with a link as not checked", () => {
    render(
      <JournalEntryList
        entries={[
          entry({ id: id(1) }),
          entry({ id: id(2), workUrl: "https://example.com/post", workStatus: "published", lesson: "A lesson" }),
        ]}
        questTitles={titles}
      />
    );
    expect(screen.getByText("Self-reported")).toBeInTheDocument();
    expect(screen.getByText("Self-reported · link attached (not checked)")).toBeInTheDocument();
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.getByText("A lesson")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "https://example.com/post" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows markup as text, and makes no link of an unsafe address", () => {
    const { container } = render(
      <JournalEntryList
        entries={[
          entry({
            body: '<img src=x onerror="alert(1)"><b>bold</b>',
            lesson: "<script>alert(1)</script>",
            workUrl: "javascript:alert(1)",
          }),
        ]}
        questTitles={titles}
      />
    );
    expect(screen.getByText('<img src=x onerror="alert(1)"><b>bold</b>')).toBeInTheDocument();
    expect(container.querySelector("img, b, script")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("names Reflection / discovery by its label", () => {
    render(<JournalEntryList entries={[entry({ entryType: "reflection" })]} questTitles={titles} />);
    expect(screen.getByText("Reflection / discovery")).toBeInTheDocument();
  });
});
