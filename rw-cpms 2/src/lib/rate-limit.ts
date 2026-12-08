import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { redis } from "@/lib/redis";

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);
export async function consumeLimit(req: NextRequest, scope: string, limit: number, windowSeconds: number, subject = "") {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const key = `ratelimit:${scope}:${digest(ip)}:${digest(subject)}`;
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds);
    return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
  } catch { return { allowed: false, remaining: 0, unavailable: true }; }
}
