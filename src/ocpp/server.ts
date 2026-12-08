import "dotenv/config";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { compare } from "bcryptjs";
import { ChargerStatus, Prisma } from "@prisma/client";
import { WebSocket, WebSocketServer, RawData } from "ws";
import Redis from "ioredis";
import { prisma } from "@/lib/prisma";
import { redis, redisKeys, releaseOwnedLock } from "@/lib/redis";
import { decryptTenantCredentials } from "@/lib/tenant-secrets";
import { getMobileMoneyProvider } from "@/integrations/mobile-money";
import { RraEbmVsdStub } from "@/integrations/ebm";
import { sendIncidentAlert } from "@/integrations/notifications";
import { applySiteLoadProfiles } from "@/ocpp/load-management";
import { allocateSessionSettlement } from "@/lib/settlements";
import { checkOcppStartAuthorization, hashOcppIdTag, isValidOcppIdTag } from "@/lib/ocpp-auth";

type ChargerIdentity = { chargerDbId: string; tenantId: string; chargePointId: string };
type ChargerConnection = ChargerIdentity & { ws: WebSocket };
type Pending = { ws: WebSocket; resolve: (payload: Record<string, unknown>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
const connections = new Map<string, ChargerConnection>();
const pendingCommands = new Map<string, Pending>();
const heartbeatTimeoutSeconds = Number(process.env.OCPP_HEARTBEAT_TIMEOUT_SECONDS ?? 180);
const commandTimeoutMs = Number(process.env.OCPP_COMMAND_TIMEOUT_MS ?? 12000);
const liveStates = new Set<ChargerStatus>(["AVAILABLE", "PREPARING", "CHARGING", "SUSPENDED_EV", "SUSPENDED_EVSE", "FINISHING", "RESERVED"]);
const statusMap: Record<string, ChargerStatus> = {
  Available: "AVAILABLE", Preparing: "PREPARING", Charging: "CHARGING", SuspendedEVSE: "SUSPENDED_EVSE",
  SuspendedEV: "SUSPENDED_EV", Finishing: "FINISHING", Reserved: "RESERVED", Unavailable: "UNAVAILABLE", Faulted: "FAULTED",
};
const frameText = (raw: RawData) => Buffer.isBuffer(raw) ? raw.toString() : Array.isArray(raw) ? Buffer.concat(raw).toString() : Buffer.from(raw).toString();
function send(ws: WebSocket, value: unknown[]) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value)); }
function callError(ws: WebSocket, id: string, code: string, description: string) { send(ws, [4, id, code, description, {}]); }
function parseBasic(header?: string) {
  if (!header?.startsWith("Basic ")) return null;
  try { const decoded = Buffer.from(header.slice(6), "base64").toString(); const i = decoded.indexOf(":"); return i < 0 ? null : { id: decoded.slice(0, i), password: decoded.slice(i + 1) }; } catch { return null; }
}
function numberValue(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

async function sendIncident(incident: { id: string; tenantId: string; chargerId: string; chargePointId: string; siteName: string; faultCode: string; detectedAt: Date; isPublic: boolean }) {
  try {
    await sendIncidentAlert({ tenantId: incident.tenantId, chargerId: incident.chargerId, chargePointId: incident.chargePointId, siteName: incident.siteName, faultCode: incident.faultCode, detectedAt: incident.detectedAt });
    await prisma.incidentLog.update({ where: { id: incident.id }, data: { notificationStatus: "SENT" } });
  } catch (error) {
    console.error("Incident alert failed", error instanceof Error ? error.message : "unknown");
    await prisma.incidentLog.update({ where: { id: incident.id }, data: { notificationStatus: "FAILED" } });
  }
  if (incident.isPublic) await submitIncidentToRura(incident.id, incident.chargePointId, incident.faultCode, incident.detectedAt);
}
async function submitIncidentToRura(incidentId: string, chargePointId: string, faultCode: string, detectedAt: Date) {
  const url = process.env.RURA_INCIDENT_WEBHOOK_URL;
  if (!url) return false;
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ incidentId, chargePointId, faultCode, detectedAt: detectedAt.toISOString() }), signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    await prisma.incidentLog.update({ where: { id: incidentId }, data: { reportedToRuraAt: new Date(), ruraReference: response.headers.get("x-reference") ?? undefined, status: "REPORTED_TO_RURA" } });
    return true;
  } catch (error) { console.error("Configured incident webhook failed", error instanceof Error ? error.message : "unknown"); return false; }
}

async function writeStatus(charger: ChargerIdentity, status: ChargerStatus, source: string, faultCode?: string) {
  const now = new Date();
  const current = await prisma.charger.findUnique({ where: { id: charger.chargerDbId }, select: { status: true, availabilitySince: true, site: { select: { name: true, publicAccess: true } } } });
  if (!current) return;
  const changed = current.status !== status;
  await prisma.$transaction(async (tx) => {
    await tx.charger.update({ where: { id: charger.chargerDbId }, data: { status, ...(changed ? { availabilitySince: now } : {}), ...(source === "HEARTBEAT" ? { lastHeartbeat: now } : {}) } });
    if (changed) await tx.chargerStatusEvent.create({ data: { tenantId: charger.tenantId, chargerId: charger.chargerDbId, status, source, occurredAt: now } });
  });
  await redis.set(redisKeys.status(charger.chargerDbId), status, "EX", 3600).catch(() => undefined);
  if (source === "HEARTBEAT") await redis.set(redisKeys.heartbeat(charger.chargerDbId), String(now.getTime()), "EX", heartbeatTimeoutSeconds * 2).catch(() => undefined);

  // Uptime uses observed status intervals only; no fictional pre-history is counted as available.
  const windowStart = new Date(now.getTime() - 30 * 86400_000);
  const [prior, events] = await Promise.all([
    prisma.chargerStatusEvent.findFirst({ where: { chargerId: charger.chargerDbId, occurredAt: { lt: windowStart } }, orderBy: { occurredAt: "desc" }, select: { status: true } }),
    prisma.chargerStatusEvent.findMany({ where: { chargerId: charger.chargerDbId, occurredAt: { gte: windowStart } }, orderBy: { occurredAt: "asc" }, select: { status: true, occurredAt: true } }),
  ]);
  let cursor = prior ? windowStart : (events[0]?.occurredAt ?? current.availabilitySince);
  let state = prior?.status ?? events[0]?.status ?? status;
  const observedStart = cursor;
  const transitions = prior || !events.length ? events : events.slice(1);
  let availableMs = 0;
  for (const event of transitions) {
    if (liveStates.has(state)) availableMs += Math.max(0, event.occurredAt.getTime() - cursor.getTime());
    cursor = event.occurredAt; state = event.status;
  }
  if (liveStates.has(state)) availableMs += Math.max(0, now.getTime() - cursor.getTime());
  const observedMs = Math.max(1, now.getTime() - observedStart.getTime());
  const uptime = Math.max(0, Math.min(100, availableMs / observedMs * 100));
  await prisma.charger.update({ where: { id: charger.chargerDbId }, data: { uptimePercentage: new Prisma.Decimal(uptime.toFixed(2)) } });

  const fault = status === "FAULTED" || status === "OFFLINE" || status === "UNAVAILABLE";
  if (fault && (changed || source === "HEARTBEAT_TIMEOUT")) {
    const created = await prisma.incidentLog.create({ data: { tenantId: charger.tenantId, chargerId: charger.chargerDbId, faultCode: faultCode ?? status, description: `${status} detected from ${source}`, detectedAt: now } });
    await sendIncident({ id: created.id, tenantId: charger.tenantId, chargerId: charger.chargerDbId, chargePointId: charger.chargePointId, siteName: current.site.name, faultCode: faultCode ?? status, detectedAt: now, isPublic: current.site.publicAccess });
  }
  // The configured threshold is a monitored operational target, not a claim of regulatory certification.
  if (current.site.publicAccess && uptime < 97 && now.getTime() - observedStart.getTime() >= 24 * 3600_000) {
    const existing = await prisma.incidentLog.findFirst({ where: { chargerId: charger.chargerDbId, faultCode: "AVAILABILITY_BELOW_97", status: { not: "RESOLVED" } }, select: { id: true } });
    if (!existing) {
      const created = await prisma.incidentLog.create({ data: { tenantId: charger.tenantId, chargerId: charger.chargerDbId, faultCode: "AVAILABILITY_BELOW_97", description: `Observed 30-day uptime ${uptime.toFixed(2)}% below configured 97% target`, detectedAt: now } });
      await sendIncident({ id: created.id, tenantId: charger.tenantId, chargerId: charger.chargerDbId, chargePointId: charger.chargePointId, siteName: current.site.name, faultCode: "AVAILABILITY_BELOW_97", detectedAt: now, isPublic: true });
    }
  }
}

async function retryPendingRuraReports() {
  if (!process.env.RURA_INCIDENT_WEBHOOK_URL) return;
  const pending = await prisma.incidentLog.findMany({ where: { reportedToRuraAt: null, status: { in: ["OPEN", "ACKNOWLEDGED"] }, charger: { site: { publicAccess: true } } }, include: { charger: true }, take: 50, orderBy: { detectedAt: "asc" } });
  for (const item of pending) await submitIncidentToRura(item.id, item.charger.chargePointId, item.faultCode, item.detectedAt);
}

function readMeter(payload: Record<string, unknown>) {
  const groups = Array.isArray(payload.meterValue) ? payload.meterValue as Array<Record<string, unknown>> : [];
  let energyWh: bigint | undefined, powerKw: number | undefined, voltageV: number | undefined, currentA: number | undefined, sampledAt = new Date();
  for (const group of groups) {
    if (typeof group.timestamp === "string") { const t = new Date(group.timestamp); if (!Number.isNaN(t.valueOf())) sampledAt = t; }
    const values = Array.isArray(group.sampledValue) ? group.sampledValue as Array<Record<string, unknown>> : [];
    for (const value of values) {
      const n = numberValue(value.value); if (n === null) continue;
      const measurand = typeof value.measurand === "string" ? value.measurand : "Energy.Active.Import.Register";
      const unit = typeof value.unit === "string" ? value.unit.toLowerCase() : "wh";
      if (measurand === "Energy.Active.Import.Register") energyWh = BigInt(Math.round(unit === "kwh" ? n * 1000 : n));
      if (measurand === "Power.Active.Import") powerKw = unit === "w" ? n / 1000 : n;
      if (measurand === "Voltage") voltageV = n;
      if (measurand === "Current.Import") currentA = n;
    }
  }
  return { energyWh, powerKw, voltageV, currentA, sampledAt };
}

async function onBoot(c: ChargerConnection, p: Record<string, unknown>) {
  await prisma.charger.update({ where: { id: c.chargerDbId }, data: {
    vendor: typeof p.chargePointVendor === "string" ? p.chargePointVendor.slice(0, 120) : undefined,
    model: typeof p.chargePointModel === "string" ? p.chargePointModel.slice(0, 120) : undefined,
    firmwareVersion: typeof p.firmwareVersion === "string" ? p.firmwareVersion.slice(0, 120) : undefined,
    lastHeartbeat: new Date(),
  } });
  await writeStatus(c, "UNKNOWN", "BOOT_NOTIFICATION");
  return { status: "Accepted", currentTime: new Date().toISOString(), interval: 60 };
}
async function onStatus(c: ChargerConnection, p: Record<string, unknown>) {
  const connectorId = Number(p.connectorId ?? 0), state = statusMap[String(p.status ?? "")];
  if (!state) return {};
  const errorCode = typeof p.errorCode === "string" ? p.errorCode : "NoError";
  if (connectorId > 0) await prisma.connector.updateMany({ where: { chargerId: c.chargerDbId, connectorId }, data: { status: state, errorCode } });
  await writeStatus(c, errorCode !== "NoError" ? "FAULTED" : state, "OCPP_STATUS", errorCode);
  return {};
}
async function onMeterValues(c: ChargerConnection, p: Record<string, unknown>) {
  const session = await prisma.session.findFirst({ where: { chargerId: c.chargerDbId, status: "ACTIVE" }, orderBy: { startedAt: "desc" }, include: { connector: true } });
  if (!session) return {};
  const m = readMeter(p);
  await prisma.meterSample.create({ data: { sessionId: session.id, sampledAt: m.sampledAt, ...(m.energyWh !== undefined ? { energyWh: m.energyWh } : {}), ...(m.powerKw !== undefined ? { powerKw: new Prisma.Decimal(m.powerKw) } : {}), ...(m.voltageV !== undefined ? { voltageV: new Prisma.Decimal(m.voltageV) } : {}), ...(m.currentA !== undefined ? { currentA: new Prisma.Decimal(m.currentA) } : {}) } });
  await redis.expire(redisKeys.sessionLock(c.chargerDbId, session.connector.connectorId), 86400).catch(() => undefined);
  if (m.energyWh !== undefined && session.meterStartWh !== null) {
    const kwh = Math.max(0, Number(m.energyWh - session.meterStartWh) / 1000);
    await prisma.session.update({ where: { id: session.id }, data: { kwhDelivered: new Prisma.Decimal(kwh.toFixed(4)) } });
    if (session.amountPaidRwf > 0 && Math.round(kwh * session.connector.tariffPerKwhRwf) >= session.amountPaidRwf && session.ocppTransactionId !== null) {
      const claimed = await prisma.session.updateMany({ where: { id: session.id, status: "ACTIVE" }, data: { status: "STOPPING" } });
      if (claimed.count) {
        try {
          const result = await remoteCommand(c.chargePointId, "RemoteStopTransaction", { transactionId: session.ocppTransactionId });
          if (result.status !== "Accepted") throw new Error(`RemoteStopTransaction returned ${String(result.status)}`);
        } catch (e) { await prisma.session.updateMany({ where: { id: session.id, status: "STOPPING" }, data: { status: "ACTIVE" } }); console.error("Prepaid stop failed", e instanceof Error ? e.message : "unknown"); }
      }
    }
  }
  return {};
}
async function onAuthorize(c: ChargerConnection, p: Record<string, unknown>) {
  if (!isValidOcppIdTag(p.idTag)) return { idTagInfo: { status: "Invalid" } };
  const idTagHash = hashOcppIdTag(p.idTag);
  const intent = await prisma.chargingIntent.findUnique({ where: { ocppIdTagHash: idTagHash }, include: { payment: true, connector: { select: { connectorId: true } } } });
  const authorization = checkOcppStartAuthorization(intent ? {
    chargerId: intent.chargerId, connectorNumber: intent.connector.connectorId, ocppIdTagHash: intent.ocppIdTagHash,
    status: intent.status, expiresAt: intent.expiresAt, paymentStatus: intent.payment?.status ?? null,
  } : null, { idTag: p.idTag, chargerId: c.chargerDbId });
  if (authorization !== "Accepted" || !intent) return { idTagInfo: { status: authorization } };
  if (await redis.get(redisKeys.startLock(c.chargerDbId, intent.connector.connectorId)) !== intent.id) return { idTagInfo: { status: "Invalid" } };
  return { idTagInfo: { status: "Accepted", expiryDate: intent.expiresAt.toISOString() } };
}

async function onStartTransaction(c: ChargerConnection, p: Record<string, unknown>) {
  const transactionId = Number(p.transactionId), connectorNumber = Number(p.connectorId), meterStart = BigInt(Math.round(Number(p.meterStart ?? 0)));
  if (!Number.isInteger(transactionId) || !Number.isInteger(connectorNumber) || connectorNumber < 1 || !isValidOcppIdTag(p.idTag)) return { idTagInfo: { status: "Invalid" } };
  const idTagHash = hashOcppIdTag(p.idTag);
  const intent = await prisma.chargingIntent.findUnique({ where: { ocppIdTagHash: idTagHash }, include: { payment: true, connector: true } });
  const authorization = checkOcppStartAuthorization(intent ? {
    chargerId: intent.chargerId, connectorNumber: intent.connector.connectorId, ocppIdTagHash: intent.ocppIdTagHash,
    status: intent.status, expiresAt: intent.expiresAt, paymentStatus: intent.payment?.status ?? null,
  } : null, { idTag: p.idTag, chargerId: c.chargerDbId, connectorNumber });
  if (authorization !== "Accepted" || !intent?.payment) return { idTagInfo: { status: authorization } };
  const startKey = redisKeys.startLock(c.chargerDbId, connectorNumber);
  if (await redis.get(startKey) !== intent.id) return { idTagInfo: { status: "Invalid" } };
  const lockKey = redisKeys.sessionLock(c.chargerDbId, connectorNumber);
  if (await redis.set(lockKey, String(transactionId), "EX", 86400, "NX").catch(() => null) !== "OK") return { idTagInfo: { status: "ConcurrentTx" } };
  try {
    const session = await prisma.$transaction(async (tx) => {
      const claimed = await tx.chargingIntent.updateMany({ where: { id: intent.id, status: "START_REQUESTED", ocppIdTagHash: idTagHash }, data: { status: "CHARGING", ocppIdTagHash: null } });
      if (claimed.count !== 1) throw new Error("OCPP authorization tag was already consumed");
      const created = await tx.session.create({ data: { tenantId: intent.tenantId, siteId: intent.siteId, chargerId: c.chargerDbId, connectorId: intent.connectorId, intentId: intent.id, ocppTransactionId: transactionId, driverPhone: intent.driverPhone, meterStartWh: meterStart, amountPaidRwf: intent.amountRequestedRwf, status: "ACTIVE", startedAt: new Date() } });
      await tx.payment.update({ where: { id: intent.payment!.id }, data: { sessionId: created.id } });
      return created;
    });
    await releaseOwnedLock(startKey, intent.id).catch(() => undefined);
    await writeStatus(c, "CHARGING", "START_TRANSACTION");
    await applySiteLoadProfiles(intent.siteId).catch(e => console.error("Load profile application failed", e instanceof Error ? e.message : "unknown"));
    console.info("OCPP session started", { sessionId: session.id, chargePointId: c.chargePointId });
    return { transactionId, idTagInfo: { status: "Accepted" } };
  } catch (e) { await redis.del(lockKey).catch(() => undefined); throw e; }
}
async function onStopTransaction(c: ChargerConnection, p: Record<string, unknown>) {
  const transactionId = Number(p.transactionId), meterStop = BigInt(Math.round(Number(p.meterStop ?? 0)));
  const session = await prisma.session.findFirst({ where: { chargerId: c.chargerDbId, ocppTransactionId: transactionId, status: { in: ["ACTIVE", "STOPPING"] } }, include: { intent: { include: { payment: true } }, connector: true, site: true, tenant: true } });
  if (!session) return { idTagInfo: { status: "Invalid" } };
  const kwh = Math.max(0, Number(meterStop - (session.meterStartWh ?? meterStop)) / 1000);
  const finalCost = Math.max(0, Math.round(kwh * session.connector.tariffPerKwhRwf));
  const settlement = allocateSessionSettlement({
    paidRwf: session.amountPaidRwf, finalCostRwf: finalCost,
    electricityCostRwf: Math.round(kwh * session.site.electricityCostPerKwhRwf),
    platformCommissionBps: session.tenant.platformCommissionBps, hostShareBps: session.site.hostShareBps,
  });
  const refundRwf = settlement.amountRefundedRwf;
  const amountDueRwf = settlement.amountDueRwf;
  await prisma.$transaction(async (tx) => {
    await tx.session.update({ where: { id: session.id }, data: { meterStopWh: meterStop, kwhDelivered: new Prisma.Decimal(kwh.toFixed(4)), amountRefundedRwf: refundRwf, amountDueRwf, status: "COMPLETED", stoppedAt: new Date() } });
    if (session.intent) await tx.chargingIntent.update({ where: { id: session.intent.id }, data: { status: refundRwf ? "REFUND_PENDING" : "COMPLETED" } });
    await tx.splitSettlement.createMany({ data: [
      { tenantId: session.tenantId, sessionId: session.id, paymentId: session.intent?.payment?.id, leg: "ELECTRICITY_REIMBURSEMENT", amountRwf: settlement.electricityReimbursementRwf },
      { tenantId: session.tenantId, sessionId: session.id, paymentId: session.intent?.payment?.id, leg: "SITE_HOST_SHARE", amountRwf: settlement.siteHostShareRwf },
      { tenantId: session.tenantId, sessionId: session.id, paymentId: session.intent?.payment?.id, leg: "PLATFORM_FEE", amountRwf: settlement.platformFeeRwf },
      { tenantId: session.tenantId, sessionId: session.id, paymentId: session.intent?.payment?.id, leg: "OPERATOR_NET", amountRwf: settlement.operatorNetRwf },
    ] });
    await tx.ebmReceipt.upsert({ where: { sessionId: session.id }, create: { tenantId: session.tenantId, sessionId: session.id, receiptNumber: `IG-${session.id.slice(-10).toUpperCase()}`, status: "PENDING" }, update: {} });
  });
  if (session.intent?.payment) {
    if (refundRwf) {
      try {
        const config = process.env.PAYMENT_MODE === "live" ? { settlementAccount: session.tenant.momoSettlementAccount, credentials: decryptTenantCredentials(session.tenant.momoCredentialsCiphertext) ?? {} } : undefined;
        const result = await getMobileMoneyProvider(session.intent.payment.provider, config).refund({ tenantId: session.tenantId, providerReference: session.intent.payment.providerReference, amountRwf: refundRwf, reason: "Unused prepaid charging balance" });
        await prisma.payment.update({ where: { id: session.intent.payment.id }, data: { refundedRwf: refundRwf, status: result.demo ? "REFUNDED" : "REFUND_PENDING" } });
        if (result.demo) await prisma.chargingIntent.update({ where: { id: session.intent.id }, data: { status: "REFUNDED" } });
      } catch (e) { await prisma.payment.update({ where: { id: session.intent.payment.id }, data: { status: "REFUND_PENDING" } }); console.error("Refund remains pending", e instanceof Error ? e.message : "unknown"); }
    } else await prisma.payment.update({ where: { id: session.intent.payment.id }, data: { status: "CAPTURED" } });
  }
  try {
    const taxRwf = session.tenant.vatRateBps ? Math.round(finalCost * session.tenant.vatRateBps / (10000 + session.tenant.vatRateBps)) : 0;
    const receipt = await new RraEbmVsdStub().issueReceipt({ tin: session.tenant.tin ?? "", receiptNumber: `IG-${session.id.slice(-10).toUpperCase()}`, amountRwf: finalCost, taxRwf, currency: "RWF", description: `EV charge ${kwh.toFixed(3)} kWh`, phone: session.driverPhone });
    await prisma.ebmReceipt.update({ where: { sessionId: session.id }, data: { status: "ISSUED", mrcCode: receipt.mrcCode, qrPayload: receipt.qrPayload, providerRef: receipt.providerReference, issuedAt: receipt.issuedAt } });
  } catch (e) { console.info("EBM receipt is pending provider integration", e instanceof Error ? e.message : "not configured"); }
  await writeStatus(c, "AVAILABLE", "STOP_TRANSACTION");
  await redis.del(redisKeys.sessionLock(c.chargerDbId, session.connector.connectorId)).catch(() => undefined);
  await applySiteLoadProfiles(session.siteId).catch(e => console.error("Load recalculation failed", e instanceof Error ? e.message : "unknown"));
  return { idTagInfo: { status: "Accepted" } };
}
async function handleCall(c: ChargerConnection, ws: WebSocket, id: string, action: string, p: Record<string, unknown>) {
  try {
    let result: Record<string, unknown>;
    switch (action) {
      case "BootNotification": result = await onBoot(c, p); break;
      case "Heartbeat": await prisma.charger.update({ where: { id: c.chargerDbId }, data: { lastHeartbeat: new Date() } }); await redis.set(redisKeys.heartbeat(c.chargerDbId), String(Date.now()), "EX", heartbeatTimeoutSeconds * 2).catch(() => undefined); result = { currentTime: new Date().toISOString() }; break;
      case "StatusNotification": result = await onStatus(c, p); break;
      case "MeterValues": result = await onMeterValues(c, p); break;
      case "StartTransaction": result = await onStartTransaction(c, p); break;
      case "StopTransaction": result = await onStopTransaction(c, p); break;
      case "Authorize": result = await onAuthorize(c, p); break;
      case "DiagnosticsStatusNotification": case "FirmwareStatusNotification": case "DataTransfer": result = {}; break;
      default: callError(ws, id, "NotImplemented", `Action ${action} is not implemented`); return;
    }
    send(ws, [3, id, result]);
  } catch (e) { console.error("OCPP call processing failed", { action, chargePointId: c.chargePointId, error: e instanceof Error ? e.message : "unknown" }); callError(ws, id, "InternalError", "Request could not be processed"); }
}
function handleFrame(c: ChargerConnection, ws: WebSocket, raw: RawData) {
  let frame: unknown; try { frame = JSON.parse(frameText(raw)); } catch { callError(ws, "invalid", "FormationViolation", "Invalid JSON"); return; }
  if (!Array.isArray(frame)) return;
  if (frame[0] === 3 && typeof frame[1] === "string") { const wait = pendingCommands.get(frame[1]); if (wait) { clearTimeout(wait.timer); pendingCommands.delete(frame[1]); wait.resolve((frame[2] ?? {}) as Record<string, unknown>); } return; }
  if (frame[0] !== 2 || typeof frame[1] !== "string" || typeof frame[2] !== "string" || !frame[3] || typeof frame[3] !== "object" || Array.isArray(frame[3])) { callError(ws, "invalid", "FormationViolation", "Expected OCPP CALL [2, uniqueId, action, payload]"); return; }
  void handleCall(c, ws, frame[1], frame[2], frame[3] as Record<string, unknown>);
}

export function remoteCommand(chargePointId: string, action: "RemoteStartTransaction" | "RemoteStopTransaction" | "SetChargingProfile", payload: Record<string, unknown>) {
  const connection = connections.get(chargePointId);
  if (!connection || connection.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Charger is not connected"));
  const id = randomUUID();
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => { pendingCommands.delete(id); reject(new Error(`${action} timed out`)); }, commandTimeoutMs);
    pendingCommands.set(id, { ws: connection.ws, resolve, reject, timer });
    send(connection.ws, [2, id, action, payload]);
  });
}
async function commandListener() {
  const sub = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  await sub.subscribe(redisKeys.commands);
  sub.on("message", async (_channel, raw) => {
    try {
      const cmd = JSON.parse(raw) as { id: string; chargePointId: string; action: "RemoteStartTransaction" | "RemoteStopTransaction" | "SetChargingProfile"; payload: Record<string, unknown> };
      const result = await remoteCommand(cmd.chargePointId, cmd.action, cmd.payload);
      await redis.publish(redisKeys.commandResult(cmd.id), JSON.stringify({ ok: true, result }));
    } catch (e) {
      try { const cmd = JSON.parse(raw) as { id: string }; await redis.publish(redisKeys.commandResult(cmd.id), JSON.stringify({ ok: false, error: e instanceof Error ? e.message : "Command failed" })); } catch {}
    }
  });
}
async function monitor() {
  const cutoff = new Date(Date.now() - heartbeatTimeoutSeconds * 1000);
  const stale = await prisma.charger.findMany({ where: { status: { not: "OFFLINE" }, OR: [{ lastHeartbeat: { lt: cutoff } }, { lastHeartbeat: null, createdAt: { lt: cutoff } }] }, take: 500 });
  for (const item of stale) await writeStatus({ chargerDbId: item.id, tenantId: item.tenantId, chargePointId: item.chargePointId }, "OFFLINE", "HEARTBEAT_TIMEOUT", "HeartbeatTimeout");
  await retryPendingRuraReports();
}

export async function createOcppServer() {
  const server = createServer((req, res) => {
  if (req.url === "/" || req.url === "/healthz") {
    res.writeHead(200, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify({ ok: true, service: "Iteme Grid OCPP" }));
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => protocols.has("ocpp1.6") ? "ocpp1.6" : false });
  server.on("upgrade", async (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    const prefix = (process.env.OCPP_PATH ?? "/ocpp").replace(/\/$/, "");
    if (!pathname.startsWith(`${prefix}/`)) { socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return; }
    const chargePointId = decodeURIComponent(pathname.slice(prefix.length + 1));
    if (!chargePointId || chargePointId.length > 120) { socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return; }
    try {
      const charger = await prisma.charger.findUnique({ where: { chargePointId } });
      if (!charger) { socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return; }
      const auth = parseBasic(req.headers.authorization);
      const insecureLocal = process.env.NODE_ENV !== "production" && process.env.OCPP_ALLOW_INSECURE_LOCAL === "true";
      const valid = auth?.id === chargePointId && charger.ocppPasswordHash ? await compare(auth.password, charger.ocppPasswordHash) : insecureLocal;
      if (!valid) { socket.write("HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"Iteme Grid OCPP\"\r\n\r\n"); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => {
        const c: ChargerConnection = { ws, chargerDbId: charger.id, tenantId: charger.tenantId, chargePointId };
        const old = connections.get(chargePointId); if (old?.ws.readyState === WebSocket.OPEN) old.ws.close(4001, "Replaced by a newer authenticated session");
        connections.set(chargePointId, c);
        ws.on("message", (raw) => handleFrame(c, ws, raw));
        ws.on("close", () => { if (connections.get(chargePointId)?.ws === ws) connections.delete(chargePointId); void writeStatus(c, "OFFLINE", "SOCKET_CLOSED", "ConnectionClosed").catch(e => console.error("disconnect status failed", e instanceof Error ? e.message : "unknown")); });
        ws.on("error", e => console.error("OCPP websocket error", { chargePointId, error: e.message }));
        wss.emit("connection", ws, req);
      });
    } catch (e) { console.error("OCPP handshake error", e instanceof Error ? e.message : "unknown"); socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n"); socket.destroy(); }
  });
  const port = Number(process.env.OCPP_PORT ?? 9000);
  await new Promise<void>(resolve => server.listen(port, "0.0.0.0", resolve));
  await commandListener();
  const interval = setInterval(() => void monitor().catch(e => console.error("OCPP monitor error", e instanceof Error ? e.message : "unknown")), Math.max(15000, Math.floor(heartbeatTimeoutSeconds * 500)));
  console.info(`Iteme Grid OCPP 1.6J listening on ws://0.0.0.0:${port}${process.env.OCPP_PATH ?? "/ocpp"}/{chargePointId}`);
  return { server, wss, close: async () => { clearInterval(interval); for (const c of connections.values()) c.ws.close(); wss.close(); server.close(); await prisma.$disconnect(); } };
}
if (process.env.RUN_OCPP_SERVER === "true" || process.argv[1]?.includes("server.ts")) createOcppServer().catch(e => { console.error("OCPP server startup failed", e); process.exit(1); });
