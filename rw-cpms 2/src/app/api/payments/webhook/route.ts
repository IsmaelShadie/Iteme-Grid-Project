import { createHmac, timingSafeEqual } from "node:crypto";
import { createOcppIdTag, hashOcppIdTag } from "@/lib/ocpp-auth";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { jsonError } from "@/lib/http";
import { requestOcppCommand } from "@/lib/ocpp-command";
import { getMobileMoneyProvider } from "@/integrations/mobile-money";
import { decryptTenantCredentials } from "@/lib/tenant-secrets";
import { redis, redisKeys, releaseOwnedLock } from "@/lib/redis";

export const runtime = "nodejs";
const schema = z.object({ intentId: z.string().min(8), providerReference: z.string().min(1), status: z.enum(["SUCCESS", "FAILED"]), amountRwf: z.number().int().positive(), demo: z.boolean().optional() });
function signatureValid(raw: string, supplied: string | null) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret || !supplied) return false;
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const normalized = supplied.replace(/^sha256=/i, "");
  const a = Buffer.from(expected, "hex"), b = Buffer.from(normalized, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
async function refundCapturedIntent(intent: { id: string; tenantId: string; payment: { id: string; provider: "MTN_MOMO" | "AIRTEL_MONEY" | "MOCK"; providerReference: string; amountRwf: number }; tenant: { momoSettlementAccount: string | null; momoCredentialsCiphertext: string | null } }, reason: string) {
  await prisma.$transaction([
    prisma.chargingIntent.update({ where: { id: intent.id }, data: { status: "REFUND_PENDING", ocppIdTagHash: null } }),
    prisma.payment.update({ where: { id: intent.payment.id }, data: { status: "REFUND_PENDING", paidAt: new Date() } }),
  ]);
  try {
    const config = process.env.PAYMENT_MODE === "live" ? { settlementAccount: intent.tenant.momoSettlementAccount, credentials: decryptTenantCredentials(intent.tenant.momoCredentialsCiphertext) ?? {} } : undefined;
    const result = await getMobileMoneyProvider(intent.payment.provider, config).refund({ tenantId: intent.tenantId, providerReference: intent.payment.providerReference, amountRwf: intent.payment.amountRwf, reason });
    if (result.demo) {
      await prisma.$transaction([
        prisma.chargingIntent.update({ where: { id: intent.id }, data: { status: "REFUNDED" } }),
        prisma.payment.update({ where: { id: intent.payment.id }, data: { status: "REFUNDED", refundedRwf: intent.payment.amountRwf } }),
      ]);
      return "REFUNDED";
    }
  } catch (error) { console.error("Refund is pending provider confirmation", error instanceof Error ? error.message : "unknown"); }
  return "REFUND_PENDING";
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!signatureValid(raw, req.headers.get("x-iteme-signature"))) return jsonError("Invalid webhook signature.", 401);
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return jsonError("Invalid JSON body.", 400); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) return jsonError("Invalid payment confirmation payload.", 400);
  const body = parsed.data;
  const intent = await prisma.chargingIntent.findUnique({ where: { id: body.intentId }, include: { payment: true, charger: true, connector: true, tenant: true } });
  if (!intent || !intent.payment || intent.payment.providerReference !== body.providerReference || intent.payment.amountRwf !== body.amountRwf) return jsonError("Payment reference, intent, or amount does not match.", 404);
  const refundIntent = { id: intent.id, tenantId: intent.tenantId, payment: intent.payment!, tenant: intent.tenant };
  if (["START_REQUESTED", "CHARGING", "COMPLETED", "REFUND_PENDING", "REFUNDED"].includes(intent.status)) return Response.json({ ok: true, intentId: intent.id, status: intent.status, idempotentReplay: true });
  if (intent.status !== "PAYMENT_PENDING") return jsonError(`Intent is ${intent.status} and cannot be confirmed.`, 409);
  if (body.status === "FAILED") {
    await prisma.$transaction([
      prisma.chargingIntent.update({ where: { id: intent.id }, data: { status: "FAILED" } }),
      prisma.payment.update({ where: { id: intent.payment.id }, data: { status: "FAILED" } }),
    ]);
    return Response.json({ ok: true, intentId: intent.id, status: "FAILED" });
  }
  if (process.env.PAYMENT_MODE === "live" && body.demo) return jsonError("Demo confirmations are not accepted while live payments are enabled.", 400);
  if (process.env.PAYMENT_MODE !== "live" && !body.demo) return jsonError("Local mock mode accepts only explicitly marked demo confirmations.", 400);
  if (intent.expiresAt <= new Date()) {
    const refundStatus = await refundCapturedIntent(refundIntent, "Payment confirmed after charging intent expired");
    return Response.json({ ok: false, intentId: intent.id, status: refundStatus, error: "Payment arrived after expiry; charging was not started." }, { status: 202 });
  }

  const startKey = redisKeys.startLock(intent.chargerId, intent.connector.connectorId);
  let acquired: string | null;
  try { acquired = await redis.set(startKey, intent.id, "EX", 180, "NX"); }
  catch { return jsonError("Session reservation service unavailable; provider must retry this callback.", 503); }
  if (acquired !== "OK") {
    const refundStatus = await refundCapturedIntent(refundIntent, "Another charging start already reserved this connector");
    return Response.json({ ok: false, intentId: intent.id, status: refundStatus, error: "Connector is reserved for another start; refund is being handled." }, { status: 202 });
  }
  const idTag = createOcppIdTag();
  try {
    await prisma.$transaction([
      prisma.chargingIntent.update({ where: { id: intent.id }, data: { status: "START_REQUESTED", paidAt: new Date(), ocppIdTagHash: hashOcppIdTag(idTag) } }),
      prisma.payment.update({ where: { id: intent.payment.id }, data: { status: "CAPTURED", paidAt: new Date() } }),
    ]);
  } catch (error) {
    await releaseOwnedLock(startKey, intent.id).catch(() => undefined);
    throw error;
  }
  try {
    const result = await requestOcppCommand({ chargePointId: intent.charger.chargePointId, action: "RemoteStartTransaction", payload: { connectorId: intent.connector.connectorId, idTag } });
    if (result.status !== "Accepted") throw new Error(`Charger returned ${String(result.status ?? "no status")}`);
    return Response.json({ ok: true, intentId: intent.id, status: "START_REQUESTED", chargerAccepted: true, demo: Boolean(body.demo) });
  } catch (error) {
    console.error("Remote start after payment failed", error instanceof Error ? error.message : "unknown");
    await releaseOwnedLock(startKey, intent.id).catch(() => undefined);
    const refundStatus = await refundCapturedIntent(refundIntent, "Charger failed to accept RemoteStartTransaction");
    return Response.json({ ok: false, intentId: intent.id, status: refundStatus, error: "Charger did not accept the start request; refund remains subject to provider confirmation." }, { status: 502 });
  }
}
