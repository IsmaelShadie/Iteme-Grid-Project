import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { jsonError, normalizeRwPhone, rwPhone } from "@/lib/http";

export const runtime = "nodejs";
type Context = { params: Promise<{ intentId: string }> };
export async function GET(req: NextRequest, context: Context) {
  const { intentId } = await context.params;
  const phoneRaw = req.nextUrl.searchParams.get("phone") ?? "";
  const phone = normalizeRwPhone(phoneRaw);
  if (!z.string().min(8).max(100).safeParse(intentId).success || !rwPhone.test(phone)) return jsonError("Invalid status request.", 400);
  const intent = await prisma.chargingIntent.findFirst({
    where: { id: intentId, driverPhone: phone },
    include: { session: { include: { meterSamples: { orderBy: { sampledAt: "desc" }, take: 1 }, receipt: true } }, connector: true },
  });
  if (!intent) return jsonError("Charging request not found.", 404);
  const session = intent.session;
  return Response.json({
    intentId: intent.id, status: intent.status,
    session: session ? {
      status: session.status, kwhDelivered: Number(session.kwhDelivered), amountPaidRwf: session.amountPaidRwf,
      amountRefundedRwf: session.amountRefundedRwf, amountDueRwf: session.amountDueRwf, remainingBalanceRwf: Math.max(0, session.amountPaidRwf - Math.round(Number(session.kwhDelivered) * intent.connector.tariffPerKwhRwf)),
      elapsedSeconds: Math.max(0, Math.floor(((session.stoppedAt ?? new Date()).getTime() - (session.startedAt ?? session.createdAt).getTime()) / 1000)),
      startedAt: session.startedAt, stoppedAt: session.stoppedAt,
      powerKw: session.meterSamples[0]?.powerKw ? Number(session.meterSamples[0].powerKw) : null,
      ebmReceipt: session.receipt?.status === "ISSUED" ? { receiptNumber: session.receipt.receiptNumber, mrcCode: session.receipt.mrcCode, qrPayload: session.receipt.qrPayload } : { status: session.receipt?.status ?? "PENDING" },
    } : null,
    tariffPerKwhRwf: intent.connector.tariffPerKwhRwf,
  }, { headers: { "cache-control": "no-store, private" } });
}
