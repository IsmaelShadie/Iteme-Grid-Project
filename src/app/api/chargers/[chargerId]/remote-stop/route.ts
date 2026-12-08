import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { authorizeTenant, tenantWhere } from "@/lib/auth";
import { requestOcppCommand } from "@/lib/ocpp-command";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
type Context = { params: Promise<{ chargerId: string }> };
const schema = z.object({ sessionId: z.string().min(8).optional() });
export async function POST(req: NextRequest, context: Context) {
  const { principal, response } = await authorizeTenant(req, ["SUPER_ADMIN", "TENANT_ADMIN", "SITE_MANAGER", "FLEET_MANAGER"]);
  if (response || !principal) return response;
  const { chargerId } = await context.params;
  const input = schema.safeParse(await req.json().catch(() => ({})));
  if (!input.success) return jsonError("Invalid remote stop request.", 400);
  const charger = await prisma.charger.findFirst({ where: { id: chargerId, ...tenantWhere(principal), ...(principal.role === "SITE_MANAGER" ? { site: { managers: { some: { id: principal.sub } } } } : {}) } });
  if (!charger) return jsonError("Charger not found.", 404);
  let fleetIds: string[] | undefined;
  if (principal.role === "FLEET_MANAGER") {
    const user = await prisma.user.findUnique({ where: { id: principal.sub }, include: { managedFleets: { select: { id: true } } } });
    fleetIds = user?.managedFleets.map((f) => f.id) ?? [];
  }
  const session = await prisma.session.findFirst({ where: { chargerId, ...(input.data.sessionId ? { id: input.data.sessionId } : {}), status: "ACTIVE", ...tenantWhere(principal), ...(fleetIds ? { fleetId: { in: fleetIds } } : {}) }, orderBy: { startedAt: "desc" } });
  if (!session?.ocppTransactionId) return jsonError("No active OCPP transaction was found.", 409);
  const claimed = await prisma.session.updateMany({ where: { id: session.id, status: "ACTIVE" }, data: { status: "STOPPING" } });
  if (!claimed.count) return jsonError("Session is already stopping or complete.", 409);
  try {
    const result = await requestOcppCommand({ chargePointId: charger.chargePointId, action: "RemoteStopTransaction", payload: { transactionId: session.ocppTransactionId } });
    if (result.status !== "Accepted") throw new Error(`Charger returned ${String(result.status ?? "unknown")}`);
    return Response.json({ ok: true, sessionId: session.id, status: "STOPPING", note: "Waiting for OCPP StopTransaction to close and meter the session." });
  } catch (error) {
    await prisma.session.updateMany({ where: { id: session.id, status: "STOPPING" }, data: { status: "ACTIVE" } });
    return jsonError(error instanceof Error ? error.message : "Remote stop failed.", 502);
  }
}
