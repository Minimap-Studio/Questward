// Browser-side calls to the subquest API, on the same fetch wrapper as the quest
// editor: no call redirects on 401 or throws, so no error path can unmount a form
// and lose what was typed. Status 0 means the request never got an answer.
import { callApi, type ApiResult } from "@/libs/quests/client";
import type { ErrorResponse } from "@/libs/subquests/schema";

export type SubquestResult<T> = Omit<ApiResult<T>, "error"> & { error?: ErrorResponse | null };

export const call = <T,>(url: string, init?: { method?: string; body?: unknown }) =>
  callApi<T>(url, init) as Promise<SubquestResult<T>>;

export const stageUrl = (questId: string, stageId: string) =>
  `/api/quests/${questId}/stages/${stageId}/subquests`;

export const subquestUrl = (questId: string, stageId: string, subquestId: string) =>
  `${stageUrl(questId, stageId)}/${subquestId}`;

export const stagePath = (questId: string, stageId: string) =>
  `/dashboard/quests/${questId}/stages/${stageId}`;

export const subquestPath = (questId: string, stageId: string, subquestId: string) =>
  `${stagePath(questId, stageId)}/subquests/${subquestId}`;

/** What to tell the user when a request failed in a way the form cannot fix. */
export function failureMessage(result: SubquestResult<unknown>, doing: string): string {
  if (result.status === 401) return "You are signed out. Your input is still here.";
  if (result.status === 0) return `Could not reach the server. Your input is still here. ${doing}`;
  if (result.status === 404) return "This was not found. It may have been removed.";
  if (result.status >= 500 || !result.error?.error) {
    return `Something went wrong. Your input is still here. ${doing}`;
  }
  return result.error.error;
}
