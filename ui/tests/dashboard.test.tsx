import { Children, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SessionGuard from "@/components/SessionGuard";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LayoutPrivate from "@/app/dashboard/layout";
import Dashboard from "@/app/dashboard/page";
import { createClient } from "@/libs/supabase/server";
import { listQuests } from "@/libs/quests";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/libs/quests", () => ({ listQuests: vi.fn() }));
vi.mock("@/components/ButtonAccount", () => ({ default: (): null => null }));
vi.mock("@/components/QuestForm", () => ({ default: (): null => null }));
vi.mock("@/components/SessionGuard", () => ({ default: (): null => null }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

const signedIn = (user: { id: string } | null) =>
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user } }) },
  } as never);

beforeEach(() => {
  vi.mocked(listQuests).mockReset().mockResolvedValue([]);
});

describe("dashboard", () => {
  it("redirects signed-out visitors from the layout and the page", async () => {
    signedIn(null);

    await expect(LayoutPrivate({ children: null })).rejects.toThrow(
      "redirect /signin"
    );
    await expect(Dashboard()).rejects.toThrow("redirect /signin");
    expect(listQuests).not.toHaveBeenCalled();
  });

  it("gives the session guard the signed-in user's id", async () => {
    signedIn({ id: "a" });

    const layout = await LayoutPrivate({ children: null });

    const guard = Children.toArray(layout.props.children).find(
      (child) => isValidElement(child) && child.type === SessionGuard
    );
    expect(guard).toMatchObject({ props: { userId: "a" } });
  });

  it("shows an empty state", async () => {
    signedIn({ id: "a" });

    const html = renderToStaticMarkup(await Dashboard());

    expect(html).toContain("No quests yet");
  });

  it("lists the session user's quests", async () => {
    signedIn({ id: "a" });
    vi.mocked(listQuests).mockResolvedValue([
      { id: "1", title: "Learn to sail", created_at: "2026-12-14" },
    ]);

    const html = renderToStaticMarkup(await Dashboard());

    expect(listQuests).toHaveBeenCalledWith(expect.anything(), "a");
    expect(html).toContain("Learn to sail");
    expect(html).not.toContain("No quests yet");
  });
});
