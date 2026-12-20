// safe-next, the middleware redirect and the sign-in callback (magic link and Google).
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createServerClient } from "@supabase/ssr";
import { GET as callback } from "@/app/api/auth/callback/route";
import { safeNext } from "@/libs/auth/safe-next";
import { updateSession } from "@/libs/supabase/middleware";
import { createClient } from "@/libs/supabase/server";
import { config as middlewareConfig } from "@/middleware";

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

describe("safeNext", () => {
  it.each([
    "/dashboard",
    "/dashboard?x=1",
    "/dashboard/quests/1?tab=a&b=%2F#notes",
  ])("keeps %s", (value) => {
    expect(safeNext(value)).toBe(value);
  });

  it.each([
    null,
    "",
    "dashboard",
    "https://evil.example/dashboard",
    "javascript:alert(1)",
    "//evil.example/dashboard",
    "/\\evil.example",
    "\\\\evil.example",
    "/dashboard\\..\\..\\signin",
    "/\t/evil.example",
    "/",
    "/signin",
    "/dashboardx",
    "/dashboard/../signin",
    "/dashboard/%2e%2e/signin",
    "/api/quests",
  ])("replaces %j with /dashboard", (value) => {
    expect(safeNext(value)).toBe("/dashboard");
  });
});

describe("middleware", () => {
  let user: { id: string } | null;

  beforeEach(() => {
    user = null;
    // getUser() refreshes or clears the session cookie, as Supabase does.
    vi.mocked(createServerClient).mockImplementation(((
      _url: string,
      _key: string,
      { cookies }: any
    ) => ({
      auth: {
        getUser: async () => {
          cookies.setAll([
            {
              name: "sb-token",
              value: user ? "fresh" : "",
              options: { path: "/", maxAge: user ? 100 : 0 },
            },
          ]);
          return { data: { user } };
        },
      },
    })) as never);
  });

  const visit = (path: string) =>
    updateSession(new NextRequest(`http://localhost${path}`));

  it.each(["/dashboard", "/dashboard?x=1", "/dashboard/a/b?y=2&z=3"])(
    "redirects a signed-out visit to %s, keeping it as next",
    async (path) => {
      const res = await visit(path);
      const location = new URL(res.headers.get("location"));

      expect(location.pathname).toBe("/signin");
      expect(location.searchParams.get("next")).toBe(path);
      expect(res.headers.get("set-cookie")).toContain("sb-token=;");
      expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    }
  );

  it("lets a signed-in user through with the refreshed cookie", async () => {
    user = { id: "a" };

    const res = await visit("/dashboard");

    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toContain("sb-token=fresh");
  });

  it.each(["/api/quests", "/api/quests/1", "/signin", "/", "/dashboardx"])(
    "does not redirect %s",
    async (path) => {
      expect((await visit(path)).headers.get("location")).toBeNull();
    }
  );

  it("also runs on private paths that look like images", () => {
    expect(middlewareConfig.matcher).toContain("/dashboard/:path*");
  });
});

describe("sign-in callback", () => {
  const exchange = vi.fn();

  beforeEach(() => {
    exchange.mockReset().mockResolvedValue({ error: null });
    vi.mocked(createClient).mockResolvedValue({
      auth: { exchangeCodeForSession: exchange },
    } as never);
  });

  const open = async (query: string) => {
    const res = await callback(
      new NextRequest(`http://localhost/api/auth/callback${query}`)
    );
    return new URL(res.headers.get("location"));
  };

  const next = encodeURIComponent("/dashboard?x=1");

  it("signs in and lands on next", async () => {
    const location = await open(`?code=abc&next=${next}`);

    expect(exchange).toHaveBeenCalledWith("abc");
    expect(location.href).toBe("http://localhost/dashboard?x=1");
  });

  it("ignores an unsafe next", async () => {
    const location = await open("?code=abc&next=//evil.example");

    expect(location.href).toBe("http://localhost/dashboard");
  });

  it.each([
    ["the exchange fails", "?code=abc&", { error: { message: "bad code" } }],
    ["the link has expired", "?error_code=otp_expired&", { error: null }],
  ])("returns to sign-in when %s", async (_name, query, result) => {
    exchange.mockResolvedValue(result);

    const location = await open(`${query}next=${next}`);

    expect(location.pathname).toBe("/signin");
    expect(location.searchParams.get("error")).toBe("link");
    expect(location.searchParams.get("next")).toBe("/dashboard?x=1");
  });

  it("names Google when a Google sign-in fails, whether Supabase sent an error or a bad code", async () => {
    // An uninvited account: Supabase sends an error and no code.
    const refused = await open(
      `?error=access_denied&error_code=signup_disabled&provider=google&next=${next}`
    );
    expect(refused.pathname).toBe("/signin");
    expect(refused.searchParams.get("error")).toBe("google");
    expect(refused.searchParams.get("next")).toBe("/dashboard?x=1");
    expect(exchange).not.toHaveBeenCalled();

    exchange.mockResolvedValue({ error: { message: "bad code" } });
    const bad = await open(`?code=abc&provider=google&next=${next}`);
    expect(bad.searchParams.get("error")).toBe("google");
  });

  it("treats any other provider value like a magic link", async () => {
    const location = await open("?error=x&provider=github");
    expect(location.searchParams.get("error")).toBe("link");
  });

  it("signs a Google user in and lands on next", async () => {
    const location = await open(`?code=abc&provider=google&next=${next}`);

    expect(exchange).toHaveBeenCalledWith("abc");
    expect(location.href).toBe("http://localhost/dashboard?x=1");
  });

  it("returns to sign-in when the exchange throws", async () => {
    exchange.mockRejectedValue(new Error("network"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const location = await open("?code=abc");

    expect(location.pathname).toBe("/signin");
  });
});
