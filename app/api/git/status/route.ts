import { NextRequest } from "next/server";
import { readGitStatus } from "@/lib/git/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const cwd = request.nextUrl.searchParams.get("cwd") ?? "";
  const result = await readGitStatus(cwd);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
