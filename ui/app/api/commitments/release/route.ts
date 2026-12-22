import type { NextRequest } from "next/server";
import { releaseSchema } from "@/libs/commitments/contract";
import { commitmentChange } from "@/libs/commitments/http";
import { release } from "@/libs/commitments/repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Pauses, completes or archives an active project. A remaining secondary becomes
// primary in the same transaction.
export async function POST(req: NextRequest) {
  return commitmentChange(req, releaseSchema, release);
}
