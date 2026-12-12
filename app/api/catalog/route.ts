import { CatalogError, catalogDirectory, discoverCatalog } from "@/lib/server/native-catalog";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  try {
    const cwd = await catalogDirectory(url.searchParams.get("cwd"));
    const result = await discoverCatalog(cwd, url.searchParams.get("refresh") === "1");
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof CatalogError ? error.message : "Could not initialize native Codex discovery." },
      { status: error instanceof CatalogError ? error.status : 503 });
  }
}
