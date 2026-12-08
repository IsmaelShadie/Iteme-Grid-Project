import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { authorizeTenant, tenantWhere } from "@/lib/auth";

export const runtime = "nodejs";
export async function GET(req: NextRequest) {
  const { principal, response } = await authorizeTenant(req, ["SUPER_ADMIN", "TENANT_ADMIN", "SITE_MANAGER", "FLEET_MANAGER"]);
  if (response || !principal) return response;
  const base = tenantWhere(principal);
  let siteIds: string[] | undefined;
  let fleetIds: string[] | undefined;
  if (principal.role === "SITE_MANAGER") {
    const user = await prisma.user.findUnique({ where: { id: principal.sub }, include: { managedSites: { select: { id: true } } } });
    siteIds = user?.managedSites.map((s) => s.id) ?? [];
  }
  if (principal.role === "FLEET_MANAGER") {
    const user = await prisma.user.findUnique({ where: { id: principal.sub }, include: { managedFleets: { select: { id: true } } } });
    fleetIds = user?.managedFleets.map((f) => f.id) ?? [];
    const fleetSites = await prisma.session.findMany({ where: { ...base, fleetId: { in: fleetIds } }, distinct: ["siteId"], select: { siteId: true } });
    siteIds = fleetSites.map((s) => s.siteId);
  }
  const sessionScope = {
    ...base,
    ...(siteIds ? { siteId: { in: siteIds } } : {}),
    ...(fleetIds ? { fleetId: { in: fleetIds } } : {}),
  };
  const chargerScope = { ...base, ...(siteIds ? { siteId: { in: siteIds } } : {}) };
  const siteScope = { ...base, ...(siteIds ? { id: { in: siteIds } } : {}) };
  const paymentScope = {
    ...base,
    ...(siteIds ? { session: { is: { siteId: { in: siteIds } } } } : {}),
    ...(fleetIds ? { session: { is: { fleetId: { in: fleetIds } } } } : {}),
  };
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [sites, chargers, activeSessions, completedSessions, energy, payments, openIncidents, uptime, recentSessions] = await Promise.all([
    prisma.site.count({ where: siteScope }),
    prisma.charger.groupBy({ by: ["status"], where: chargerScope, _count: { _all: true } }),
    prisma.session.count({ where: { ...sessionScope, status: { in: ["STARTING", "ACTIVE", "STOPPING"] } } }),
    prisma.session.count({ where: { ...sessionScope, status: "COMPLETED", stoppedAt: { gte: since } } }),
    prisma.session.aggregate({ where: { ...sessionScope, status: "COMPLETED", stoppedAt: { gte: since } }, _sum: { kwhDelivered: true } }),
    prisma.payment.aggregate({ where: { ...base, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] }, paidAt: { gte: since } }, _sum: { amountRwf: true, refundedRwf: true }, _count: { _all: true } }),
    principal.role === "FLEET_MANAGER" ? Promise.resolve(0) : prisma.incidentLog.count({ where: { ...base, status: { in: ["OPEN", "ACKNOWLEDGED", "REPORTED_TO_RURA"] }, ...(siteIds ? { charger: { siteId: { in: siteIds } } } : {}) } }),
    prisma.charger.aggregate({ where: chargerScope, _avg: { uptimePercentage: true } }),
    prisma.session.findMany({ where: sessionScope, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, status: true, driverPhone: true, kwhDelivered: true, amountPaidRwf: true, startedAt: true, stoppedAt: true, site: { select: { name: true } }, charger: { select: { chargePointId: true } } } }),
  ]);
  const chargerCounts = Object.fromEntries(chargers.map((row) => [row.status.toLowerCase(), row._count._all]));
  const captured = payments._sum.amountRwf ?? 0;
  const refunded = payments._sum.refundedRwf ?? 0;
  return Response.json({
    window: { from: since.toISOString(), to: new Date().toISOString() },
    sites, chargers: { total: chargers.reduce((sum, x) => sum + x._count._all, 0), byStatus: chargerCounts },
    sessions: { active: activeSessions, completedLast30Days: completedSessions, recent: recentSessions.map((s) => ({ ...s, driverPhone: `${s.driverPhone.slice(0, 5)}••••${s.driverPhone.slice(-2)}`, kwhDelivered: Number(s.kwhDelivered) })) },
    energyKwhLast30Days: Number(energy._sum.kwhDelivered ?? 0),
    paymentsLast30Days: { count: payments._count._all, capturedRwf: captured, refundedRwf: refunded, netRwf: captured - refunded },
    openIncidents, averageChargerUptimePercent: Number(uptime._avg.uptimePercentage ?? 0),
    scope: principal.role === "SUPER_ADMIN" ? "platform" : principal.role === "FLEET_MANAGER" ? "managed-fleets" : principal.role === "SITE_MANAGER" ? "managed-sites" : "tenant",
  }, { headers: { "cache-control": "no-store, private" } });
}
