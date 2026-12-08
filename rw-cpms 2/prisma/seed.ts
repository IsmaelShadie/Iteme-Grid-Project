import "dotenv/config";
import { hash } from "bcryptjs";
import { prisma } from "../src/lib/prisma";

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") throw new Error("Refusing demo seed in production.");
  const tenant = await prisma.tenant.upsert({ where: { slug: "iteme-demo-rwanda" }, update: {}, create: {
    name: "Iteme Grid Demo Operator", slug: "iteme-demo-rwanda", status: "ACTIVE", countryCode: "RW", currency: "RWF",
    tin: "", momoProvider: "MTN_MOMO", monthlySubscriptionRwf: 0, platformCommissionBps: 500, vatRateBps: 0,
  } });
  const password = process.env.DEMO_PASSWORD ?? "ChangeMe-123!";
  const passwordHash = await hash(password, 12);
  await prisma.user.upsert({ where: { email: "admin@itemegrid.demo" }, update: { passwordHash }, create: {
    email: "admin@itemegrid.demo", name: "Demo Platform Admin", role: "SUPER_ADMIN", passwordHash,
  } });
  await prisma.user.upsert({ where: { email: "operator@itemegrid.demo" }, update: { tenantId: tenant.id, passwordHash }, create: {
    tenantId: tenant.id, email: "operator@itemegrid.demo", name: "Demo Tenant Admin", role: "TENANT_ADMIN", passwordHash,
  } });
  const site = await prisma.site.upsert({ where: { tenantId_name: { tenantId: tenant.id, name: "Kigali Demo Site" } }, update: {}, create: {
    tenantId: tenant.id, name: "Kigali Demo Site", address: "Kigali, Rwanda", city: "Kigali", district: "Gasabo",
    latitude: -1.9441, longitude: 30.0619, maxGridCapacityKw: 60, electricityCostPerKwhRwf: 180, hostShareBps: 1500,
    ruraLicenseNumber: "DEMO-NOT-A-LICENSE", publicAccess: true,
  } });
  const chargePointId = process.env.CHARGE_POINT_ID ?? "IG-DEMO-001";
  const chargerPassword = process.env.OCPP_SIM_PASSWORD ?? "demo-ocpp-password";
  const chargerPasswordHash = await hash(chargerPassword, 10);
  const charger = await prisma.charger.upsert({ where: { chargePointId }, update: { ocppPasswordHash: chargerPasswordHash }, create: {
    tenantId: tenant.id, siteId: site.id, chargePointId, vendor: "ItemeGridSimulator", model: "Virtual-AC-7kW",
    firmwareVersion: "0.1.0", ocppVersion: "1.6J", ocppPasswordHash: chargerPasswordHash, status: "AVAILABLE", lastHeartbeat: new Date(),
  } });
  await prisma.connector.upsert({ where: { chargerId_connectorId: { chargerId: charger.id, connectorId: 1 } }, update: { status: "AVAILABLE" }, create: {
    tenantId: tenant.id, chargerId: charger.id, connectorId: 1, type: "TYPE2", maxKw: 7.2, tariffPerKwhRwf: 450, status: "AVAILABLE",
  } });
  console.log("Demo tenant/charger seeded.");
  console.log(`Tenant: ${tenant.name}; chargePointId: ${chargePointId}; OCPP password: ${chargerPassword}`);
  console.log("Demo dashboard logins: admin@itemegrid.demo or operator@itemegrid.demo / DEMO_PASSWORD (default ChangeMe-123!). Change these before any shared environment.");
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => prisma.$disconnect());
