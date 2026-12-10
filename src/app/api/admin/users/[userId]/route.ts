import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getPrincipal } from "@/lib/auth";

export const runtime = "nodejs";
const schema = z.object({ isActive: z.boolean() }).strict();

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const principal = await getPrincipal(req);
  if (!principal || principal.role !== "SUPER_ADMIN") return Response.json({ error: "Forbidden" }, { status: 403 });
  const actor = await prisma.user.findUnique({ where: { id: principal.sub }, select: { role: true, isActive: true } });
  if (!actor?.isActive || actor.role !== "SUPER_ADMIN") return Response.json({ error: "Forbidden" }, { status: 403 });
  const { userId } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Choose whether the account should be active." }, { status: 400 });
  if (userId === principal.sub && !parsed.data.isActive) return Response.json({ error: "You cannot deactivate your own account." }, { status: 400 });
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true } });
  if (!target) return Response.json({ error: "User not found." }, { status: 404 });
  if (!parsed.data.isActive && target.role === "SUPER_ADMIN" && target.isActive) {
    const activeAdmins = await prisma.user.count({ where: { role: "SUPER_ADMIN", isActive: true } });
    if (activeAdmins <= 1) return Response.json({ error: "The last active platform administrator cannot be deactivated." }, { status: 409 });
  }
  const user = await prisma.user.update({ where: { id: userId }, data: { isActive: parsed.data.isActive }, select: { id: true, name: true, email: true, role: true, tenantId: true, isActive: true, createdAt: true, tenant: { select: { name: true } } } });
  return Response.json({ user }, { headers: { "cache-control": "no-store, private" } });
}
