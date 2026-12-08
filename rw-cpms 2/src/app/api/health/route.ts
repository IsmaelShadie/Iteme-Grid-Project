import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
export const runtime = "nodejs";
export async function GET() {
  const checks: Record<string, string> = { service: "ok" };
  try { await prisma.$queryRaw`SELECT 1`; checks.postgres = "ok"; } catch { checks.postgres = "unavailable"; }
  try { await redis.ping(); checks.redis = "ok"; } catch { checks.redis = "unavailable"; }
  const ok = checks.postgres === "ok" && checks.redis === "ok";
  return Response.json({ ok, service: "Iteme Grid CPMS", checks }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
