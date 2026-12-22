// Browser-side calls to the quest API. These use fetch, not libs/api.ts: that
// client redirects on 401, which would throw away what the user typed. Every
// outcome comes back as a value, so no error path can unmount a form.
import type { ErrorResponse } from "./schema";

// One shape, not a union: with `strict` off in tsconfig, TypeScript does not
// narrow on `ok`. `data` is set when `ok`, `error` when not (null if the body
// was not an API error). Status 0 means the request never got an answer.
export type ApiResult<T> = {
  ok: boolean;
  status: number;
  data?: T;
  error?: ErrorResponse | null;
};

export async function callApi<T>(
  url: string,
  init?: { method?: string; body?: unknown }
): Promise<ApiResult<T>> {
  let res: Response;

  try {
    res = await fetch(url, {
      method: init?.method ?? "GET",
      headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, error: null };
  }

  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // An error page or an empty body.
  }

  if (res.ok) return { ok: true, status: res.status, data: json as T };
  const error =
    json && typeof json === "object" && "error" in json ? (json as ErrorResponse) : null;
  return { ok: false, status: res.status, error };
}
