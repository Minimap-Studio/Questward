// @vitest-environment jsdom
// Sign-in, quest form, sign-out, session guard and the 401 handling.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { startTransition, Suspense, use, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Login from "@/app/signin/page";
import ButtonAccount from "@/components/ButtonAccount";
import QuestForm from "@/components/QuestForm";
import SessionGuard from "@/components/SessionGuard";
import apiClient from "@/libs/api";
import { googleSignInRequest } from "@/libs/auth/google";
import { magicLinkRequest } from "@/libs/auth/magic-link";
import { sessionDecision } from "@/libs/auth/session-decision";

const mocks = vi.hoisted(() => ({
  auth: {
    signInWithOtp: vi.fn(),
    signInWithOAuth: vi.fn(),
    signOut: vi.fn(),
    getUser: vi.fn(),
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
  refresh: vi.fn(),
  search: { value: "" },
}));

vi.mock("@/libs/supabase/client", () => ({
  createClient: () => ({ auth: mocks.auth }),
}));
vi.mock("react-hot-toast", () => ({
  default: mocks.toast,
  toast: mocks.toast,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(mocks.search.value),
}));

const location = {
  origin: "http://localhost",
  pathname: "/dashboard",
  search: "?x=1",
  assign: vi.fn(),
  replace: vi.fn(),
  reload: vi.fn(),
};
const signInUrl = `/signin?next=${encodeURIComponent("/dashboard?x=1")}`;

let authListener: (event: string, session: unknown) => void;
const session = (id: string) => ({ user: { id } });

const respondWith = (status: number, data: unknown) => {
  apiClient.defaults.adapter = async (config) => {
    const response = {
      status,
      data,
      config,
      headers: {},
      statusText: "",
    };
    if (status < 400) return response;
    throw Object.assign(new Error("Request failed"), { config, response });
  };
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.search.value = "";
  mocks.auth.getUser.mockResolvedValue({ data: { user: null } });
  // Headless UI measures elements; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  mocks.auth.onAuthStateChange.mockImplementation((listener) => {
    authListener = listener;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  vi.spyOn(window, "location", "get").mockReturnValue(location as never);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const value = (element: HTMLElement) => (element as HTMLInputElement).value;

describe("sign-in", () => {
  const submit = () => {
    const input = screen.getByPlaceholderText("tom@cruise.com");
    type(input, "a@example.com");
    fireEvent.submit(input.closest("form"));
    return input;
  };

  it("never creates an account and carries a safe next", () => {
    const request = magicLinkRequest(
      "a@example.com",
      "http://localhost",
      "/dashboard?x=1"
    );

    expect(request.options.shouldCreateUser).toBe(false);
    expect(request.options.emailRedirectTo).toBe(
      `http://localhost/api/auth/callback?next=${encodeURIComponent(
        "/dashboard?x=1"
      )}`
    );
  });

  it("offers Google and the email magic link, and no password", async () => {
    mocks.search.value = "next=/dashboard?x=1";
    mocks.auth.signInWithOtp.mockResolvedValue({ error: null });
    render(<Login />);

    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
    expect(screen.queryByText(/sign-up/i)).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    submit();

    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
    expect(mocks.auth.signInWithOtp).toHaveBeenCalledWith(
      magicLinkRequest("a@example.com", location.origin, "/dashboard?x=1")
    );
  });

  it.each([
    { message: "Signups not allowed for otp" },
    { code: "otp_disabled" },
  ])("answers an unknown address like a known one: %o", async (error) => {
    mocks.auth.signInWithOtp.mockResolvedValue({ error });
    render(<Login />);
    submit();

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith("Check your emails!")
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("replaces the link error with a lasting confirmation once sent", async () => {
    mocks.search.value = "error=link";
    mocks.auth.signInWithOtp.mockResolvedValue({ error: null });
    render(<Login />);
    submit();

    expect((await screen.findByRole("status")).textContent).toBe(
      "Check your emails!"
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("labels the email input", () => {
    render(<Login />);

    expect(screen.getByLabelText("Email address")).toBeTruthy();
  });

  it("keeps the address and stays usable when the request fails", async () => {
    mocks.auth.signInWithOtp.mockResolvedValue({
      error: { message: "rate limit" },
    });
    render(<Login />);
    const input = submit();

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(value(input)).toBe("a@example.com");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Send Magic Link" })
        .disabled
    ).toBe(false);
  });

  it("explains a failed magic link", () => {
    mocks.search.value = "error=link";
    render(<Login />);

    expect(screen.getByRole("alert").textContent).toMatch(/expired/);
  });

  it("explains a failed Google sign-in without naming anyone's account", () => {
    mocks.search.value = "error=google";
    render(<Login />);

    const text = screen.getByRole("alert").textContent;
    expect(text).toMatch(/Google sign-in did not work/);
    expect(text).toMatch(/invited/);
    expect(text).not.toMatch(/expired/);
  });
});

describe("Google sign-in", () => {
  const google = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: "Sign in with Google" });

  it("returns through the callback to the page that was asked for, never signing up", () => {
    expect(googleSignInRequest("http://localhost", "/dashboard/quests?x=1")).toEqual({
      provider: "google",
      options: {
        redirectTo: `http://localhost/api/auth/callback?next=${encodeURIComponent(
          "/dashboard/quests?x=1"
        )}&provider=google`,
      },
    });
    // An address outside the private area falls back to the dashboard.
    expect(googleSignInRequest("http://localhost", "//evil.example").options.redirectTo).toContain(
      `next=${encodeURIComponent("/dashboard")}&`
    );
  });

  it("starts the Google flow with the same next as the magic link", async () => {
    mocks.search.value = "next=/dashboard?x=1";
    mocks.auth.signInWithOAuth.mockResolvedValue({ error: null });
    render(<Login />);

    fireEvent.click(google());

    await waitFor(() =>
      expect(mocks.auth.signInWithOAuth).toHaveBeenCalledWith(
        googleSignInRequest(location.origin, "/dashboard?x=1")
      )
    );
    // The browser is leaving for Google: stay busy so it is not clicked twice.
    expect(google().disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Send Magic Link" }).disabled
    ).toBe(true);
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("reports a failure and stays usable", async () => {
    mocks.auth.signInWithOAuth.mockResolvedValue({ error: { message: "provider is not enabled" } });
    render(<Login />);
    type(screen.getByLabelText("Email address"), "kept@example.com");

    fireEvent.click(google());

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Could not start Google sign-in. Please try again."
      )
    );
    expect(google().disabled).toBe(false);
    expect(value(screen.getByLabelText("Email address"))).toBe("kept@example.com");
  });

  it("stays usable when the request itself throws", async () => {
    mocks.auth.signInWithOAuth.mockRejectedValue(new Error("network"));
    render(<Login />);

    fireEvent.click(google());

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    expect(google().disabled).toBe(false);
  });
});

describe("quest form", () => {
  const submit = () => {
    const input = screen.getByLabelText("Quest title");
    type(input, "Learn to sail");
    fireEvent.submit(input.closest("form"));
    return input;
  };

  it("clears the input and refreshes after creating", async () => {
    respondWith(201, { quest: {} });
    render(<QuestForm />);
    const input = submit();

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(value(input)).toBe("");
  });

  it.each([
    [500, "Something went wrong"],
    [undefined, "Network Error"],
  ])("keeps the title and explains a failure (%s)", async (status, raw) => {
    if (status) respondWith(status, { error: raw });
    else
      apiClient.defaults.adapter = async (config) => {
        throw Object.assign(new Error(raw), { config });
      };
    render(<QuestForm />);
    const input = submit();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not create the quest. Please try again."
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(value(input)).toBe("Learn to sail");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("shows the server's reason for rejected input", async () => {
    respondWith(400, { error: "Title is too long" });
    render(<QuestForm />);
    submit();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Title is too long"
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("stays busy until the refreshed list arrives", async () => {
    let finishRefresh: () => void;
    mocks.refresh.mockImplementation(() => {
      // Stands in for the router, which suspends the transition.
      startTransition(() => {
        setList(
          new Promise<string>((resolve) => {
            finishRefresh = () => resolve("done");
          })
        );
      });
    });
    let setList: (list: Promise<string>) => void;
    const initial = Object.assign(Promise.resolve("old"), {
      status: "fulfilled",
      value: "old",
    });
    const List = () => {
      const [list, update] = useState<Promise<string>>(initial);
      setList = update;
      return <p>{use(list)}</p>;
    };
    respondWith(201, { quest: {} });
    render(
      <Suspense>
        <QuestForm />
        <List />
      </Suspense>
    );
    submit();
    const button = screen.getByRole<HTMLButtonElement>("button");

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(button.disabled).toBe(true);

    await act(async () => finishRefresh());
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});

describe("API 401", () => {
  it("does a full load of sign-in with the current path as next", async () => {
    respondWith(401, { error: "Unauthorized" });

    await expect(apiClient.get("/quests")).rejects.toThrow();

    expect(location.assign).toHaveBeenCalledWith(signInUrl);
  });
});

describe("sign-out", () => {
  const logOut = async () => {
    render(<ButtonAccount />);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(await screen.findByText("Logout"));
  };

  it("replaces the page with a full load of the homepage", async () => {
    mocks.auth.signOut.mockResolvedValue({ error: null });
    await logOut();

    await waitFor(() => expect(location.replace).toHaveBeenCalledWith("/"));
  });

  it("stays and reports a failure", async () => {
    mocks.auth.signOut.mockResolvedValue({ error: { name: "AuthError" } });
    await logOut();

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    expect(location.replace).not.toHaveBeenCalled();
  });
});

describe("session guard", () => {
  it("decides from the signed-in user", () => {
    expect(sessionDecision("a", "a")).toBe("stay");
    expect(sessionDecision("a", "b")).toBe("reload");
    expect(sessionDecision("a", null)).toBe("signin");
  });

  it("reloads when another account signs in", () => {
    render(<SessionGuard userId="a" />);

    act(() => authListener("SIGNED_IN", session("a")));
    expect(location.reload).not.toHaveBeenCalled();

    act(() => authListener("SIGNED_IN", session("b")));
    expect(location.reload).toHaveBeenCalled();
  });

  it("goes to sign-in when the session ends in another tab", () => {
    render(<SessionGuard userId="a" />);

    act(() => authListener("SIGNED_OUT", null));

    expect(location.replace).toHaveBeenCalledWith(signInUrl);
  });

  it.each([
    ["visibilitychange", () => document, () => new Event("visibilitychange")],
    ["pageshow", () => window, () => new Event("pageshow")],
  ])("rechecks the session on %s", async (_name, target, event) => {
    mocks.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    render(<SessionGuard userId="a" />);

    target().dispatchEvent(event());

    await waitFor(() =>
      expect(location.replace).toHaveBeenCalledWith(signInUrl)
    );
  });

  it("hides a page restored from the back/forward cache until checked", async () => {
    mocks.auth.getSession.mockResolvedValue({
      data: { session: session("a") },
      error: null,
    });
    render(<SessionGuard userId="a" />);

    window.dispatchEvent(
      Object.assign(new Event("pageshow"), { persisted: true })
    );
    expect(document.documentElement.style.visibility).toBe("hidden");

    await waitFor(() =>
      expect(document.documentElement.style.visibility).toBe("")
    );
    expect(location.replace).not.toHaveBeenCalled();
  });

  it("stays put when the session cannot be checked", async () => {
    mocks.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: { name: "AuthRetryableFetchError" },
    });
    render(<SessionGuard userId="a" />);

    window.dispatchEvent(new Event("pageshow"));
    await waitFor(() => expect(mocks.auth.getSession).toHaveBeenCalled());

    expect(location.replace).not.toHaveBeenCalled();
  });
});
