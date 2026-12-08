import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import WebSocket from "ws";

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
const chargePointId = process.env.CHARGE_POINT_ID ?? "IG-DEMO-001";
const connectorId = Number(process.env.CONNECTOR_ID ?? 1);
const apiBase = process.env.NEXT_API_URL ?? "http://localhost:3000";
const phone = process.env.SIM_PHONE ?? "+250780000001";
const amountRwf = Number(process.env.SIM_AMOUNT_RWF ?? 5000);
const seconds = Number(process.env.SIM_CHARGE_SECONDS ?? 20);
const powerKw = Number(process.env.SIM_POWER_KW ?? 7.2);
const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? "local-demo-secret-change-me";
const pendingCalls = new Map<string, Pending>();
let ws: WebSocket;
let txId = 40_001;
let meterWh = 250_000;
let charging = false;
let stopped = false;
let currentConnectorId = connectorId;
let currentIdTag = "SIM-DRIVER";

function call(action: string, payload: Record<string, unknown>, timeoutMs = 12_000): Promise<any> {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pendingCalls.delete(id); reject(new Error(`${action} response timeout`)); }, timeoutMs);
    pendingCalls.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify([2, id, action, payload]));
  });
}
function reply(id: string, payload: Record<string, unknown>) { ws.send(JSON.stringify([3, id, payload])); }
async function post(path: string, payload: unknown) {
  const response = await fetch(`${apiBase}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(body)}`);
  return body;
}
async function sendMockPaymentWebhook(intentId: string, providerReference: string) {
  const body = JSON.stringify({ intentId, providerReference, status: "SUCCESS", amountRwf, demo: true });
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  const response = await fetch(`${apiBase}/api/payments/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-iteme-signature": signature }, body });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Mock payment callback failed ${response.status}: ${JSON.stringify(json)}`);
  console.log("Demo payment callback accepted:", json);
}

async function runChargingSimulation(remoteStart: Record<string, unknown>) {
  if (charging) return;
  const requestedConnectorId = Number(remoteStart.connectorId);
  if (!Number.isInteger(requestedConnectorId) || requestedConnectorId < 1 || typeof remoteStart.idTag !== "string") throw new Error("RemoteStartTransaction is missing a valid connectorId or idTag");
  currentConnectorId = requestedConnectorId;
  currentIdTag = remoteStart.idTag;
  charging = true;
  const authorization = await call("Authorize", { idTag: currentIdTag });
  if (authorization.idTagInfo?.status !== "Accepted") throw new Error(`Authorize rejected: ${JSON.stringify(authorization)}`);
  const accepted = await call("StartTransaction", { connectorId: currentConnectorId, idTag: currentIdTag, meterStart: meterWh, timestamp: new Date().toISOString() });
  if (accepted.idTagInfo?.status !== "Accepted") throw new Error(`StartTransaction rejected: ${JSON.stringify(accepted)}`);
  txId = Number(accepted.transactionId);
  console.log(`Session started: OCPP transaction ${txId}`);
  const ticks = Math.max(1, Math.ceil(seconds / 5));
  for (let i = 1; i <= ticks && !stopped; i++) {
    await new Promise((r) => setTimeout(r, Math.min(5000, seconds * 1000 / ticks)));
    meterWh += Math.round(powerKw * 1000 * Math.min(5, seconds / ticks) / 3600);
    const samples = [{ timestamp: new Date().toISOString(), sampledValue: [
      { value: String(meterWh), measurand: "Energy.Active.Import.Register", unit: "Wh" },
      { value: String(powerKw), measurand: "Power.Active.Import", unit: "kW" },
    ] }];
    await call("MeterValues", { connectorId, transactionId: txId, meterValue: samples });
    console.log(`MeterValues: ${(meterWh / 1000).toFixed(3)} kWh total at ${powerKw} kW`);
  }
  await stopTransaction("Local simulator complete");
}
async function stopTransaction(reason: string) {
  if (stopped || !charging) return;
  stopped = true;
  const result = await call("StopTransaction", { transactionId: txId, meterStop: meterWh, timestamp: new Date().toISOString(), reason, idTag: currentIdTag });
  console.log("Session stopped:", result);
  const status = await fetch(`${apiBase}/api/scan/status/${encodeURIComponent(currentIntentId)}?phone=${encodeURIComponent(phone)}`).then((r) => r.json());
  console.log("Driver session status:", status);
  setTimeout(() => { ws.close(); process.exit(0); }, 300);
}
let currentIntentId = "";

async function main() {
  if (process.env.PAYMENT_MODE === "live") throw new Error("Simulator refuses to send mock callbacks when PAYMENT_MODE=live.");
  const url = `${(process.env.OCPP_WS_URL ?? "ws://localhost:9000/ocpp").replace(/\/$/, "")}/${encodeURIComponent(chargePointId)}`;
  const protocols = ["ocpp1.6"];
  const password = process.env.OCPP_SIM_PASSWORD ?? "demo-ocpp-password";
  const authorization = Buffer.from(`${chargePointId}:${password}`).toString("base64");
  ws = new WebSocket(url, protocols, { headers: { authorization: `Basic ${authorization}` } });
  ws.on("message", async (data) => {
    let frame: any;
    try { frame = JSON.parse(data.toString()); } catch { console.error("Invalid OCPP frame"); return; }
    if (frame[0] === 3 && pendingCalls.has(frame[1])) {
      const pending = pendingCalls.get(frame[1])!; clearTimeout(pending.timer); pendingCalls.delete(frame[1]); pending.resolve(frame[2] ?? {}); return;
    }
    if (frame[0] !== 2) return;
    const [_, id, action, payload] = frame;
    if (action === "RemoteStartTransaction") {
      reply(id, { status: "Accepted" });
      void runChargingSimulation(payload as Record<string, unknown>).catch((e) => { console.error(e); process.exitCode = 1; ws.close(); });
    } else if (action === "RemoteStopTransaction") {
      reply(id, { status: "Accepted" });
      void stopTransaction("Remote").catch((e) => console.error("Remote stop failed", e));
    } else {
      reply(id, {});
    }
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve()); ws.once("error", reject);
    setTimeout(() => reject(new Error("OCPP connect timeout")), 10_000).unref();
  });
  console.log(`Connected to ${url} as ${chargePointId}`);
  const boot = await call("BootNotification", { chargePointVendor: "ItemeGridSimulator", chargePointModel: "Virtual-AC-7kW", firmwareVersion: "0.1.0" });
  if (boot.status !== "Accepted") throw new Error(`BootNotification rejected: ${JSON.stringify(boot)}`);
  await call("Heartbeat", {});
  await call("StatusNotification", { connectorId: 0, status: "Available", errorCode: "NoError", timestamp: new Date().toISOString() });
  await call("StatusNotification", { connectorId, status: "Available", errorCode: "NoError", timestamp: new Date().toISOString() });
  console.log("Boot accepted; charger and connector are Available.");

  const quote = await post("/api/scan/quote", { chargePointId, connectorId });
  console.log("QR scan quote:", quote);
  const payment = await post("/api/scan/pay", { chargePointId, connectorId, phone, amountRwf, provider: "MTN_MOMO", idempotencyKey: `sim-${randomUUID()}` });
  currentIntentId = payment.intentId;
  if (!payment.demo) throw new Error("Expected demo payment mode; refusing to test with live collection.");
  console.log(`Mock checkout created for ${amountRwf} RWF; no real payment is collected.`);
  await sendMockPaymentWebhook(payment.intentId, payment.providerReference);
  const timeout = setTimeout(() => { if (!stopped) { console.error("No RemoteStartTransaction received. Is the CSMS Redis command listener running?"); ws.close(); process.exit(1); } }, 20_000);
  timeout.unref();
}

main().catch((error) => { console.error("Simulator failed:", error instanceof Error ? error.message : error); process.exit(1); });
