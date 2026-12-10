import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getPrincipal } from "@/lib/auth";

export const runtime = "nodejs";

async function isActiveSuperAdmin(req: NextRequest) {
  const principal = await getPrincipal(req);
  if (!principal || principal.role !== "SUPER_ADMIN") return false;
  const user = await prisma.user.findUnique({ where: { id: principal.sub }, select: { role: true, isActive: true } });
  return user?.isActive === true && user.role === "SUPER_ADMIN";
}

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  countryCode: z.string().trim().length(2).default("RW"),
}).strict();

export async function GET(req: NextRequest) {
  if (!(await isActiveSuperAdmin(req))) return Response.json({ error: "Forbidden" }, { status: 403 });
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, slug: true, status: true, countryCode: true, _count: { select: { users: true, sites: true } } },
  });
  return Response.json({ tenants }, { headers: { "cache-control": "no-store, private" } });
}

export async function POST(req: NextRequest) {
  if (!(await isActiveSuperAdmin(req))) return Response.json({ error: "Forbidden" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Enter a tenant name and a two-letter country code." }, { status: 400 });
  const base = parsed.data.name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "tenant";
  let slug = base;
  for (let suffix = 2; await prisma.tenant.findUnique({ where: { slug }, select: { id: true } }); suffix++) {
    slug = `${base.slice(0, 58 - String(suffix).length)}-${suffix}`;
  }
  const tenant = await prisma.tenant.create({ data: { name: parsed.data.name, slug, countryCode: parsed.data.countryCode.toUpperCase() }, select: { id: true, name: true, slug: true, status: true, countryCode: true } });
  return Response.json({ tenant }, { status: 201, headers: { "cache-control": "no-store" } });
}
