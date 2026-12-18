import config from "@/config";

const PRIVATE_ROOT = config.auth.callbackUrl;
const BASE = "http://internal.invalid";

// Where to send a user after sign-in. Only paths inside the private area are
// allowed; everything else falls back to the dashboard.
export function safeNext(value: string | null | undefined): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    // Browsers treat backslashes as slashes and drop tabs and newlines.
    /[\\\u0000-\u001f\u007f]/.test(value)
  ) {
    return PRIVATE_ROOT;
  }

  // Parsing resolves "..", so check the path the browser would really request.
  const url = new URL(value, BASE);
  const isPrivate =
    url.pathname === PRIVATE_ROOT ||
    url.pathname.startsWith(`${PRIVATE_ROOT}/`);

  if (url.origin !== BASE || !isPrivate) return PRIVATE_ROOT;

  return url.pathname + url.search + url.hash;
}

export function signInPath(next: string | null | undefined): string {
  return `${config.auth.loginUrl}?next=${encodeURIComponent(safeNext(next))}`;
}
