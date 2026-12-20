// @vitest-environment jsdom
// The progression map component and page. Selecting and toggling views must be
// local: no fetch, no Supabase call.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import QuestMapPage from "@/app/dashboard/quests/[questId]/map/page";
import QuestMap from "@/components/QuestMap";
import type { QuestMap as QuestMapData, MapStage } from "@/libs/quests/map";
import { getQuestMap } from "@/libs/quests/map";
import { createClient } from "@/libs/supabase/server";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/libs/quests/map", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/libs/quests/map")>()),
  getQuestMap: vi.fn(),
}));
vi.mock("@/components/ButtonAccount", () => ({ default: (): null => null }));

const QUEST = "11111111-1111-4111-8111-111111111111";

const stage = (id: string, name: string, extra: Partial<MapStage> = {}): MapStage => ({
  id,
  name,
  status: "later",
  purpose: null,
  capabilities: null,
  suggestedPilot: null,
  readinessCriteria: [],
  remainingQuestions: [],
  assessedAvailable: false,
  completedAt: null,
  evidence: [],
  ...extra,
});

const billNye = (): QuestMapData => ({
  questId: QUEST,
  title: "Bill Nye",
  stages: [
    stage("s1", "Short-form text", { status: "completed", completedAt: "2026-11-01T10:00:00Z", purpose: "Practice writing." }),
    stage("s2", "Newsletter", {
      status: "available",
      assessedAvailable: true,
      purpose: "Build a publishing habit.",
      readinessCriteria: ["Ships weekly"],
      remainingQuestions: ["Which platform?"],
    }),
    stage("s3", "YouTube"),
    stage("s4", "Podcast"),
  ],
});

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const stageButtons = () =>
  screen
    .getAllByRole("button")
    .filter((b) => b.hasAttribute("aria-pressed") && !["Path", "List"].includes(b.textContent ?? ""));

describe("QuestMap", () => {
  it("shows Bill Nye's stages in order, each with one text status", () => {
    render(<QuestMap questId={QUEST} initial={billNye()} />);

    expect(stageButtons().map((b) => b.textContent)).toEqual([
      "Short-form textCompleted",
      "NewsletterAvailable to try",
      "YouTubeLater",
      "PodcastLater",
    ]);
  });

  it("opens a stage's details, including a later one, with 'No evidence linked yet'", () => {
    render(<QuestMap questId={QUEST} initial={billNye()} />);

    fireEvent.click(screen.getByRole("button", { name: /^Newsletter/ }));
    const details = screen.getByRole("region", { name: "Newsletter" });
    expect(details).toHaveTextContent("Build a publishing habit.");
    expect(within(details).getByText("No evidence linked yet")).toBeInTheDocument();
    expect(within(details).getByText("Ships weekly")).toBeInTheDocument();
    expect(within(details).getByText("Which platform?")).toBeInTheDocument();
    for (const heading of [
      "Purpose",
      "Capabilities",
      "Suggested pilot",
      "Readiness criteria",
      "Evidence",
      "Remaining questions",
    ]) {
      expect(within(details).getByRole("heading", { name: heading })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: /^YouTube/ }));
    const later = screen.getByRole("region", { name: "YouTube" });
    expect(within(later).getAllByText("Not added yet").length).toBe(5);
  });

  it("selects the current stage first, else the first stage", () => {
    const withCurrent = billNye();
    withCurrent.stages[2].status = "current";
    const { unmount } = render(<QuestMap questId={QUEST} initial={withCurrent} />);
    expect(screen.getByRole("button", { name: /^YouTube/ })).toHaveAttribute("aria-pressed", "true");
    unmount();

    render(<QuestMap questId={QUEST} initial={billNye()} />);
    expect(screen.getByRole("button", { name: /^Short-form text/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not fetch or write when selecting or switching views, and has no activation control", () => {
    render(<QuestMap questId={QUEST} initial={billNye()} />);

    fireEvent.click(screen.getByRole("button", { name: /^YouTube/ }));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    fireEvent.click(screen.getByRole("button", { name: /^Podcast/ }));
    fireEvent.click(screen.getByRole("button", { name: "Path" }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /^(activate|make current|start|mark complete|complete)\b/i })).toBeNull();
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names.sort()).toEqual(
      ["List", "Newsletter" + "Available to try", "Path", "PodcastLater", "Short-form textCompleted", "YouTubeLater"].sort()
    );
  });

  it("offers the same stages, statuses and details in the list view, as an ordered list", () => {
    render(<QuestMap questId={QUEST} initial={billNye()} />);
    const pathButtons = stageButtons().map((b) => b.textContent);
    const pathDetails = screen.getByRole("region").textContent;

    fireEvent.click(screen.getByRole("button", { name: "List" }));

    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(stageButtons().map((b) => b.textContent)).toEqual(pathButtons);
    expect(screen.getByRole("region").textContent).toBe(pathDetails);

    fireEvent.click(screen.getByRole("button", { name: /^Newsletter/ }));
    expect(screen.getByRole("region", { name: "Newsletter" })).toHaveTextContent("Build a publishing habit.");
  });

  it("uses real buttons that stay in the tab order and mark the selected stage and view", () => {
    render(<QuestMap questId={QUEST} initial={billNye()} />);

    for (const button of [...stageButtons(), screen.getByRole("button", { name: "List" })]) {
      expect(button.tagName).toBe("BUTTON");
      expect(button.tabIndex).toBeGreaterThanOrEqual(0);
      expect(button).toHaveAttribute("type", "button");
    }
    const newsletter = screen.getByRole("button", { name: /^Newsletter/ });
    newsletter.focus();
    expect(document.activeElement).toBe(newsletter);
    fireEvent.click(newsletter);

    expect(newsletter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Short-form text/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Path" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Newsletter/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a completed stage's date, also when it is current again", () => {
    const revisited = billNye();
    revisited.stages[0].status = "current";
    render(<QuestMap questId={QUEST} initial={revisited} />);

    expect(screen.getByRole("button", { name: /^Short-form text/ })).toHaveTextContent("Current");
    expect(screen.getByRole("region")).toHaveTextContent("Completed on 2026-11-01");
  });

  it("shows evidence links only for http and https, and everything else as text", () => {
    const map = billNye();
    map.stages[0].evidence = [
      { id: "e1", label: "Safe", url: "https://example.com/a" },
      { id: "e2", label: "Plain http", url: "http://example.com/b" },
      { id: "e3", label: "Script", url: "javascript:alert(1)" },
      { id: "e4", label: "Not a URL", url: "see my notebook" },
      { id: "e5", label: "No URL", url: null },
    ];
    render(<QuestMap questId={QUEST} initial={map} />);

    const links = screen.getAllByRole("link").filter((a) => a.textContent !== "Edit this quest");
    expect(links.map((a) => a.textContent)).toEqual(["Safe", "Plain http"]);
    for (const link of links) {
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(screen.getByText("Script")).toBeInTheDocument();
    expect(screen.getByText("javascript:alert(1)").closest("a")).toBeNull();
    expect(screen.getByText("see my notebook").closest("a")).toBeNull();
  });

  it("renders user text as text, never HTML", () => {
    const map = billNye();
    map.title = "<img src=x onerror=alert(1)>";
    map.stages[0].name = "<b>bold</b>";
    map.stages[0].purpose = "<script>alert(1)</script>";
    const { container } = render(<QuestMap questId={QUEST} initial={map} />);

    expect(container.querySelector("img, script, b")).toBeNull();
    expect(screen.getByRole("region")).toHaveTextContent("<script>alert(1)</script>");
  });

  it("says so when there are no stages, and links to the editor", () => {
    render(<QuestMap questId={QUEST} initial={{ questId: QUEST, title: "Empty", stages: [] }} />);

    expect(screen.getByText("This quest has no stages yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /editor/i })).toHaveAttribute("href", `/dashboard/quests/${QUEST}`);
    expect(screen.queryByRole("button", { name: "List" })).toBeNull();
  });

  it("marks no stage as current when none is", () => {
    render(<QuestMap questId={QUEST} initial={billNye()} />);
    expect(screen.queryByText("Current")).toBeNull();
  });

  it("shows a load failure and re-fetches the endpoint on Try again", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(billNye()), { status: 200, headers: { "Content-Type": "application/json" } })
      );
    render(<QuestMap questId={QUEST} initial={null} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this map.");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this map."));
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/quests/${QUEST}/map`);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Bill Nye" })).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(stageButtons()).toHaveLength(4);
  });
});

describe("map page", () => {
  const params = (questId: string) => ({ params: Promise.resolve({ questId }) });
  const signedIn = (user: { id: string } | null) =>
    vi.mocked(createClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user } }) } } as never);

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("is not found for a malformed id, without asking the database", async () => {
    await expect(QuestMapPage(params("nope"))).rejects.toThrow("not-found");
    expect(getQuestMap).not.toHaveBeenCalled();
  });

  it("redirects a signed-out visitor to the login URL", async () => {
    signedIn(null);
    await expect(QuestMapPage(params(QUEST))).rejects.toThrow("redirect /signin");
    expect(getQuestMap).not.toHaveBeenCalled();
  });

  it("is not found for a missing or unowned quest", async () => {
    signedIn({ id: "a" });
    vi.mocked(getQuestMap).mockResolvedValue(null);
    await expect(QuestMapPage(params(QUEST))).rejects.toThrow("not-found");
    expect(getQuestMap).toHaveBeenCalledWith(expect.anything(), "a", QUEST);
  });

  it("renders the map, with the user taken from the session", async () => {
    signedIn({ id: "a" });
    vi.mocked(getQuestMap).mockResolvedValue(billNye());
    const html = renderToStaticMarkup(await QuestMapPage(params(QUEST)));
    expect(html).toContain("Bill Nye");
    expect(html).toContain("Newsletter");
  });

  it("offers the retry on a load failure and logs only the error code", async () => {
    signedIn({ id: "a" });
    vi.mocked(getQuestMap).mockRejectedValue({ code: "XX000", message: "Newsletter text" });
    const html = renderToStaticMarkup(await QuestMapPage(params(QUEST)));
    expect(html).toContain("Try again");
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).toContain("XX000");
    expect(logged).not.toContain("Newsletter");
  });
});
