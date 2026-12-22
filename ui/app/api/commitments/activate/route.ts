import type { NextRequest } from "next/server";
import { activateSchema } from "@/libs/commitments/contract";
import { commitmentChange } from "@/libs/commitments/http";
import { activate } from "@/libs/commitments/repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 409 when the revision is stale, the role is taken, a secondary has no primary,
// or the project cannot be activated from its status. Nothing changes then.
export async function POST(req: NextRequest) {
  return commitmentChange(req, activateSchema, activate);
}
