import { jwtVerify } from "jose";
import { NextRequest } from "next/server";

export type Role = "SUPER_ADMIN" | "TENANT_ADMIN" | "SITE_MANAGER" | "FLEET_MANAGER";
export type Principal = { sub: string; tenantId?: string; role: Role };
const allowed = new Set<Role>(["SUPER_ADMIN", "TENANT_ADMIN", "SITE_MANAGER", "FLEET_MANAGER"]);

export async function getPrincipal(req: NextRequest): Promise<Principal | null> {
  const raw = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.cookies.get("iteme_session")?.value;
  const secret = process.env.AUTH_JWT_SECRET;
  if (!raw || !secret || secret.length < 32) return null;
  try {
    const { payload } = await jwtVerify(raw, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    const role = payload.role;
    if (typeof payload.sub !== "string" || typeof role !== "string" || !allowed.has(role as Role)) return null;
    if (role !== "SUPER_ADMIN" && typeof payload.tenantId !== "string") return null;
    return { sub: payload.sub, tenantId: typeof payload.tenantId === "string" ? payload.tenantId : undefined, role: role as Role };
  } catch {
    return null;
  }
}

export async function authorizeTenant(req: NextRequest, roles: Role[]) {
  const principal = await getPrincipal(req);
  if (!principal) return { principal: null, response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!roles.includes(principal.role)) return { principal: null, response: Response.json({ error: "Forbidden" }, { status: 403 }) };
  return { principal, response: null };
}

export function tenantWhere(principal: Principal) {
  return principal.role === "SUPER_ADMIN" ? {} : { tenantId: principal.tenantId! };
}
