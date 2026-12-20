import { Children, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SessionGuard from "@/components/SessionGuard";
import { describe, expect, it, vi } from "vitest";
import LayoutPrivate from "@/app/dashboard/layout";
import Dashboard from "@/app/dashboard/page";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/components/ButtonAccount", () => ({ default: (): null => null }));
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

describe("dashboard", () => {
  it("redirects signed-out visitors from the layout and the page", async () => {
    signedIn(null);

    await expect(LayoutPrivate({ children: null })).rejects.toThrow(
      "redirect /signin"
    );
    await expect(Dashboard()).rejects.toThrow("redirect /signin");
  });

  it("gives the session guard the signed-in user's id", async () => {
    signedIn({ id: "a" });

    const layout = await LayoutPrivate({ children: null });

    const guard = Children.toArray(layout.props.children).find(
      (child) => isValidElement(child) && child.type === SessionGuard
    );
    expect(guard).toMatchObject({ props: { userId: "a" } });
  });

  it("links to the quest list, which loads its own data", async () => {
    signedIn({ id: "a" });

    const html = renderToStaticMarkup(await Dashboard());

    expect(html).toContain('href="/dashboard/quests"');
    expect(html).toContain("Your quests");
  });
});
