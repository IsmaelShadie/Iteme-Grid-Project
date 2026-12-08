import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { jsonError, normalizeRwPhone, rwPhone } from "@/lib/http";
import { getMobileMoneyProvider } from "@/integrations/mobile-money";
import { consumeLimit } from "@/lib/rate-limit";
import { decryptTenantCredentials } from "@/lib/tenant-secrets";

export const runtime = "nodejs";
const schema = z.object({
  chargePointId: z.string().min(1).max(120), connectorId: z.number().int().positive(),
  phone: z.string().min(9).max(20), amountRwf: z.number().int().min(500).max(2_000_000),
  provider: z.enum(["MTN_MOMO", "AIRTEL_MONEY"]).optional(), idempotencyKey: z.string().min(8).max(100).optional(),
});

export async function POST(req: NextRequest) {
  const ipLimit = await consumeLimit(req, "scan-pay-ip", 8, 300);
  if (ipLimit.unavailable) return jsonError("Abuse protection is temporarily unavailable.", 503);
  if (!ipLimit.allowed) return jsonError("Too many payment attempts. Try again later.", 429);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("Provide a valid charger, connector, Rwanda phone number, and amount (500–2,000,000 RWF).", 400);
  const input = parsed.data;
  const phone = normalizeRwPhone(input.phone);
  if (!rwPhone.test(phone)) return jsonError("Enter a valid Rwanda mobile number, e.g. +25078XXXXXXX.", 400);
  const phoneLimit = await consumeLimit(req, "scan-pay-phone", 3, 600, phone);
  if (phoneLimit.unavailable) return jsonError("Abuse protection is temporarily unavailable.", 503);
  if (!phoneLimit.allowed) return jsonError("Too many payment prompts for this number. Try again later.", 429);
  const charger = await prisma.charger.findUnique({ where: { chargePointId: input.chargePointId }, include: { site: true, tenant: true, connectors: { where: { connectorId: input.connectorId } } } });
  if (!charger || !charger.isPublic || !charger.site.publicAccess || charger.tenant.status !== "ACTIVE") return jsonError("This charging point is not accepting public payments.", 404);
  const connector = charger.connectors[0];
  if (!connector || charger.status !== "AVAILABLE" || connector.status !== "AVAILABLE") return jsonError("This connector is unavailable. Refresh the QR page and try again.", 409);
  if (!charger.tenant.momoProvider || charger.tenant.momoProvider === "MOCK") {
    if (process.env.PAYMENT_MODE === "live") return jsonError("The operator has not configured a live MTN MoMo or Airtel Money settlement account.", 409);
  }
  const provider = input.provider ?? (charger.tenant.momoProvider === "AIRTEL_MONEY" ? "AIRTEL_MONEY" : "MTN_MOMO");
  if (charger.tenant.momoProvider && charger.tenant.momoProvider !== "MOCK" && provider !== charger.tenant.momoProvider) return jsonError("This operator has not enabled the selected mobile money provider.", 400);
  const idempotencyKey = input.idempotencyKey ?? req.headers.get("idempotency-key") ?? "";
  if (idempotencyKey.length < 8) return jsonError("Send a unique Idempotency-Key for each payment attempt.", 400);
  const prior = await prisma.chargingIntent.findUnique({ where: { idempotencyKey }, include: { payment: true } });
  if (prior) return Response.json({ intentId: prior.id, status: prior.status, paymentStatus: prior.payment?.status ?? "PENDING", providerReference: prior.providerReference, demo: process.env.PAYMENT_MODE !== "live", idempotentReplay: true });

  const intentId = randomUUID();
  const amountKwh = input.amountRwf / connector.tariffPerKwhRwf;
  const expiresAt = new Date(Date.now() + 5 * 60_000);
  const reservedReference = `INIT-${intentId}`;
  try {
    // Reserve the idempotency key before contacting a payment provider so retries cannot trigger duplicate prompts.
    await prisma.chargingIntent.create({ data: {
      id: intentId, tenantId: charger.tenantId, siteId: charger.siteId, chargerId: charger.id, connectorId: connector.id,
      driverPhone: phone, amountRequestedRwf: input.amountRwf, estimatedKwh: amountKwh, provider,
      providerReference: reservedReference, idempotencyKey, expiresAt, status: "CREATED",
      payment: { create: { tenantId: charger.tenantId, provider, providerReference: reservedReference, phone, amountRwf: input.amountRwf, status: "PENDING" } },
    } });
  } catch (error) {
    const raced = await prisma.chargingIntent.findUnique({ where: { idempotencyKey }, include: { payment: true } });
    if (raced) return Response.json({ intentId: raced.id, status: raced.status, paymentStatus: raced.payment?.status ?? "PENDING", providerReference: raced.providerReference, demo: process.env.PAYMENT_MODE !== "live", idempotentReplay: true });
    throw error;
  }
  try {
    const tenantConfig = process.env.PAYMENT_MODE === "live" ? { settlementAccount: charger.tenant.momoSettlementAccount, credentials: decryptTenantCredentials(charger.tenant.momoCredentialsCiphertext) ?? {} } : undefined;
    const gateway = getMobileMoneyProvider(provider, tenantConfig);
    const collection = await gateway.requestCollection({ tenantId: charger.tenantId, phone, amountRwf: input.amountRwf, reference: intentId, description: `EV charge at ${charger.site.name}` });
    await prisma.$transaction([
      prisma.chargingIntent.update({ where: { id: intentId }, data: { providerReference: collection.providerReference, status: "PAYMENT_PENDING" } }),
      prisma.payment.update({ where: { intentId }, data: { providerReference: collection.providerReference } }),
    ]);
    return Response.json({ intentId, status: "PAYMENT_PENDING", provider, providerReference: collection.providerReference,
      amountRwf: input.amountRwf, estimatedKwh: Number(amountKwh.toFixed(3)), demo: collection.demo,
      message: collection.demo ? "DEMO ONLY: no mobile money push was sent and no funds were collected. Use the simulator webhook for local testing." : "Payment prompt requested. Charging starts only after a signed provider confirmation." }, { status: 201 });
  } catch (error) {
    await prisma.$transaction([
      prisma.chargingIntent.update({ where: { id: intentId }, data: { status: "FAILED" } }),
      prisma.payment.update({ where: { intentId }, data: { status: "FAILED" } }),
    ]);
    console.error("Mobile money collection request failed", error instanceof Error ? error.message : "unknown");
    return jsonError(error instanceof Error ? error.message : "Payment provider request failed.", 503);
  }
}
