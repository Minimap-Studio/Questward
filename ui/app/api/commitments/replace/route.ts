import type { NextRequest } from "next/server";
import { replaceSchema } from "@/libs/commitments/contract";
import { commitmentChange } from "@/libs/commitments/http";
import { replace } from "@/libs/commitments/repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Pauses the outgoing project and activates the incoming one in the intended
// role, all or nothing.
export async function POST(req: NextRequest) {
  return commitmentChange(req, replaceSchema, replace);
}
