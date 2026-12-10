import { randomBytes } from "node:crypto";
import { hash } from "bcryptjs";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getPrincipal, type Role } from "@/lib/auth";

export const runtime = "nodejs";

async function activeSuperAdmin(req: NextRequest) {
  const principal = await getPrincipal(req);
  if (!principal || principal.role !== "SUPER_ADMIN") return null;
  const user = await prisma.user.findUnique({ where: { id: principal.sub }, select: { role: true, isActive: true } });
  return user?.isActive && user.role === "SUPER_ADMIN" ? principal : null;
}

export async function GET(req: NextRequest) {
  if (!(await activeSuperAdmin(req))) return Response.json({ error: "Forbidden" }, { status: 403 });
  const [users, tenants] = await Promise.all([
    prisma.user.findMany({ orderBy: { createdAt: "desc" }, select: { id: true, name: true, email: true, role: true, tenantId: true, isActive: true, createdAt: true, tenant: { select: { name: true } } } }),
    prisma.tenant.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, status: true } }),
  ]);
  return Response.json({ users, tenants }, { headers: { "cache-control": "no-store, private" } });
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  role: z.enum(["SUPER_ADMIN", "TENANT_ADMIN"]),
  tenantId: z.string().trim().optional().nullable(),
}).strict();

export async function POST(req: NextRequest) {
  if (!(await activeSuperAdmin(req))) return Response.json({ error: "Forbidden" }, { status: 403 });
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Check the name, email, role and tenant details." }, { status: 400 });
  const input = parsed.data;
  const email = input.email.toLowerCase();
  if (input.role === "TENANT_ADMIN" && !input.tenantId) return Response.json({ error: "Choose a tenant for a tenant administrator." }, { status: 400 });
  if (input.role === "SUPER_ADMIN" && input.tenantId) return Response.json({ error: "Platform administrators are not assigned to a tenant." }, { status: 400 });
  if (input.tenantId) {
    const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
    if (!tenant) return Response.json({ error: "The selected tenant was not found." }, { status: 404 });
  }
  const initialPassword = randomBytes(24).toString("base64url");
  const passwordHash = await hash(initialPassword, 12);
  try {
    const user = await prisma.user.create({
      data: { name: input.name, email, role: input.role as Role, tenantId: input.role === "TENANT_ADMIN" ? input.tenantId! : null, passwordHash },
      select: { id: true, name: true, email: true, role: true, tenantId: true, isActive: true, createdAt: true, tenant: { select: { name: true } } },
    });
    return Response.json({ user, initialPassword }, { status: 201, headers: { "cache-control": "no-store, private" } });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return Response.json({ error: "An account with that email already exists." }, { status: 409 });
    throw error;
  }
}
