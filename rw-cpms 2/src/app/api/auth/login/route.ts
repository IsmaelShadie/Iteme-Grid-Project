import { compare } from "bcryptjs";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
const schema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(256) });
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const key = `ratelimit:login:${ip}`;
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 900);
    if (count > 20) return jsonError("Too many login attempts. Try again in 15 minutes.", 429);
  } catch { return jsonError("Authentication service temporarily unavailable.", 503); }
  const input = schema.safeParse(await req.json().catch(() => null));
  if (!input.success) return jsonError("Email and password are required.", 400);
  const user = await prisma.user.findUnique({ where: { email: input.data.email.toLowerCase().trim() } });
  if (!user || !user.isActive || !(await compare(input.data.password, user.passwordHash))) return jsonError("Invalid email or password.", 401);
  const secret = process.env.AUTH_JWT_SECRET;
  if (!secret || secret.length < 32) return jsonError("Authentication signing key is not configured securely.", 503);
  const jwt = await new SignJWT({ role: user.role, ...(user.tenantId ? { tenantId: user.tenantId } : {}) })
    .setProtectedHeader({ alg: "HS256" }).setSubject(user.id).setIssuedAt().setExpirationTime("8h").sign(new TextEncoder().encode(secret));
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return Response.json({ ok: true, user: { id: user.id, name: user.name, email: user.email, role: user.role, tenantId: user.tenantId } }, {
    headers: { "set-cookie": `iteme_session=${jwt}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${secure}`, "cache-control": "no-store" },
  });
}
