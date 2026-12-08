import { createHash, randomBytes } from "node:crypto";

/** OCPP 1.6 idTag has a 20-character limit. A one-time random token is sent to the charger; only its hash is stored. */
export function createOcppIdTag() {
  return randomBytes(10).toString("hex").toUpperCase();
}

export function isValidOcppIdTag(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 20 && /^[\x21-\x7e]+$/.test(value);
}

export function hashOcppIdTag(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export type OcppAuthorizationIntent = {
  chargerId: string;
  connectorNumber: number;
  ocppIdTagHash: string | null;
  status: string;
  expiresAt: Date;
  paymentStatus: string | null;
};

export function checkOcppStartAuthorization(
  intent: OcppAuthorizationIntent | null,
  request: { idTag: unknown; chargerId: string; connectorNumber?: number; now?: Date },
): "Accepted" | "Invalid" | "Expired" {
  if (!intent || !isValidOcppIdTag(request.idTag)) return "Invalid";
  if (intent.ocppIdTagHash !== hashOcppIdTag(request.idTag) || intent.chargerId !== request.chargerId) return "Invalid";
  if (request.connectorNumber !== undefined && intent.connectorNumber !== request.connectorNumber) return "Invalid";
  if (intent.status !== "START_REQUESTED" || !["CAPTURED", "AUTHORIZED"].includes(intent.paymentStatus ?? "")) return "Invalid";
  if (intent.expiresAt <= (request.now ?? new Date())) return "Expired";
  return "Accepted";
}
