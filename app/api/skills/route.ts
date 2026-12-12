import { scanSkills } from "@/lib/server/skills";
import { catalogDirectory, discoverSkills, CatalogError } from "@/lib/server/native-catalog";
import type { SkillsResponse } from "@/types/api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  try {
    const cwd = await catalogDirectory(url.searchParams.get("cwd"));
    try {
      const skills = await discoverSkills(cwd);
      const result: SkillsResponse = { skills: skills.filter(skill => skill.enabled), discovery: "native" };
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch {
      // Preserve the older picker on CLIs that do not implement skills/list.
      const result: SkillsResponse = { skills: scanSkills(), discovery: "filesystem" };
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    return Response.json({ error: error instanceof CatalogError ? error.message : "Skill discovery failed." }, { status: error instanceof CatalogError ? error.status : 503 });
  }
}
