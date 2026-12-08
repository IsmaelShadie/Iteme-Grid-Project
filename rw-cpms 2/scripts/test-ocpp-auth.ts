import assert from "node:assert/strict";
import { checkOcppStartAuthorization, createOcppIdTag, hashOcppIdTag, isValidOcppIdTag, type OcppAuthorizationIntent } from "../src/lib/ocpp-auth";

const tags = Array.from({ length: 1000 }, () => createOcppIdTag());
assert.equal(new Set(tags).size, tags.length, "random tags should be unique in the sample");
for (const tag of tags) {
  assert.equal(tag.length, 20, "OCPP 1.6 idTag must fit the 20-character limit");
  assert.match(tag, /^[A-F0-9]{20}$/);
  assert.equal(isValidOcppIdTag(tag), true);
}

const idTag = tags[0];
const now = new Date("2026-12-07T12:00:00.000Z");
const validIntent: OcppAuthorizationIntent = {
  chargerId: "charger-a",
  connectorNumber: 1,
  ocppIdTagHash: hashOcppIdTag(idTag),
  status: "START_REQUESTED",
  expiresAt: new Date("2026-12-07T12:05:00.000Z"),
  paymentStatus: "CAPTURED",
};
const request = { idTag, chargerId: "charger-a", connectorNumber: 1, now };
assert.equal(checkOcppStartAuthorization(validIntent, request), "Accepted");
assert.equal(checkOcppStartAuthorization(null, request), "Invalid");
assert.equal(checkOcppStartAuthorization(validIntent, { ...request, idTag: tags[1] }), "Invalid");
assert.equal(checkOcppStartAuthorization(validIntent, { ...request, chargerId: "other-charger" }), "Invalid");
assert.equal(checkOcppStartAuthorization(validIntent, { ...request, connectorNumber: 2 }), "Invalid");
assert.equal(checkOcppStartAuthorization({ ...validIntent, status: "CHARGING" }, request), "Invalid");
assert.equal(checkOcppStartAuthorization({ ...validIntent, paymentStatus: "FAILED" }, request), "Invalid");
assert.equal(checkOcppStartAuthorization({ ...validIntent, expiresAt: now }, request), "Expired");
assert.equal(checkOcppStartAuthorization(validIntent, { ...request, idTag: "" }), "Invalid");
assert.equal(checkOcppStartAuthorization(validIntent, { ...request, idTag: "X".repeat(21) }), "Invalid");
assert.equal(checkOcppStartAuthorization(validIntent, { ...request, idTag: "bad tag" }), "Invalid");
assert.equal(hashOcppIdTag(idTag), hashOcppIdTag(idTag), "the same tag must hash deterministically");
assert.notEqual(hashOcppIdTag(idTag), hashOcppIdTag(tags[1]), "different tags must have different hashes");
assert.equal(hashOcppIdTag(idTag).length, 64, "SHA-256 hash should be hex encoded");

console.log("OCPP one-time authorization tag tests passed.");
