// What an open private page should do, given who it was rendered for and who is
// signed in now.
export function sessionDecision(
  renderedUserId: string,
  currentUserId: string | null | undefined
): "stay" | "reload" | "signin" {
  if (!currentUserId) return "signin";
  return currentUserId === renderedUserId ? "stay" : "reload";
}
