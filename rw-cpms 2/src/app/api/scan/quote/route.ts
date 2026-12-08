import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { jsonError } from "@/lib/http";
import { redis } from "@/lib/redis";
import { consumeLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
const schema = z.object({ chargePointId: z.string().min(1).max(120), connectorId: z.number().int().positive() });

export async function POST(req: NextRequest) {
  const limit = await consumeLimit(req, "scan-quote", 40, 60);
  if (limit.unavailable) return jsonError("Abuse protection is temporarily unavailable.", 503);
  if (!limit.allowed) return jsonError("Too many quote requests. Please retry shortly.", 429);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Provide a valid chargePointId and connectorId.", 400);
  const { chargePointId, connectorId } = parsed.data;
  const charger = await prisma.charger.findUnique({ where: { chargePointId }, include: { site: true, connectors: { where: { connectorId } }, tenant: { select: { status: true, currency: true, momoProvider: true } } } });
  if (!charger || !charger.isPublic || !charger.site.publicAccess || charger.tenant.status !== "ACTIVE") return jsonError("This charging point is not available for public charging.", 404);
  const connector = charger.connectors[0];
  if (!connector) return jsonError("Connector not found.", 404);
  if (!["AVAILABLE"].includes(connector.status) || !["AVAILABLE", "UNKNOWN"].includes(charger.status)) return jsonError("This connector is not currently available.", 409);
  if (charger.status === "UNKNOWN" && charger.lastHeartbeat && Date.now() - charger.lastHeartbeat.getTime() > 180_000) return jsonError("Charger is not responding. Please try another station.", 409);
  const active = await prisma.session.findFirst({ where: { connectorId: connector.id, status: { in: ["STARTING", "ACTIVE", "STOPPING"] } }, select: { id: true } });
  let redisReady = true;
  try { if (redis.status === "wait") await redis.connect(); await redis.ping(); }
  catch { redisReady = false; }
  if (!redisReady) return jsonError("Charging availability check is temporarily unavailable.", 503);
  const lock = await redis.get(`lock:session:${charger.id}:${connectorId}`);
  const starting = await redis.get(`lock:start:${charger.id}:${connectorId}`);
  if (active || lock || starting) return jsonError("This connector is already in use.", 409);
  return Response.json({
    chargePointId, connectorId, connectorType: connector.type, site: charger.site.name,
    city: charger.site.city, currency: charger.tenant.currency, tariffPerKwhRwf: connector.tariffPerKwhRwf,
    maxKw: Number(connector.maxKw), paymentMethods: ["MTN_MOMO", "AIRTEL_MONEY"],
    fullChargeOption: false,
    note: "Select a prepaid RWF amount. A full-charge authorization cap is not configured for this connector yet.",
  });
}
