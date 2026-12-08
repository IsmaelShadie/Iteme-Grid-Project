import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function keyBytes() {
  const encoded = process.env.TENANT_CREDENTIALS_KEY;
  if (!encoded) throw new Error("TENANT_CREDENTIALS_KEY is not set.");
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new Error("TENANT_CREDENTIALS_KEY must be a base64-encoded 32-byte key.");
  return key;
}
export function encryptTenantCredentials(credentials: Record<string, string>) {
  const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", keyBytes(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials), "utf8"), cipher.final()]);
  return `v1:${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${encrypted.toString("hex")}`;
}
export function decryptTenantCredentials(ciphertext?: string | null): Record<string, string> | null {
  if (!ciphertext) return null;
  const [version, ivHex, tagHex, dataHex] = ciphertext.split(":");
  if (version !== "v1" || !ivHex || !tagHex || !dataHex) throw new Error("Unsupported encrypted tenant credential format.");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
  const value: unknown = JSON.parse(plaintext);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some(v => typeof v !== "string")) throw new Error("Tenant credential payload is invalid.");
  return value as Record<string, string>;
}
