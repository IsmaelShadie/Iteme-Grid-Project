import { prisma } from "@/lib/prisma";
import { remoteCommand } from "@/ocpp/server";

export type LoadDemand = { key: string; maxKw: number; phaseCount: 1 | 3; voltageV: number; weight?: number };
export type CurrentAllocation = LoadDemand & { allocatedKw: number; amps: number };

/** Weighted max-min fair kW allocation. Every connector is capped by its own max kW and site capacity is never exceeded. */
export function distributeSitePower(capacityKw: number, demand: LoadDemand[]): CurrentAllocation[] {
  const safeCapacity = Math.max(0, Number.isFinite(capacityKw) ? capacityKw : 0);
  const allocations = new Map<string, number>(demand.map((d) => [d.key, 0]));
  let remaining = safeCapacity;
  let active = demand.filter((d) => d.maxKw > 0);
  for (let pass = 0; pass < demand.length + 1 && active.length && remaining > 1e-9; pass++) {
    const weightTotal = active.reduce((sum, d) => sum + Math.max(0.01, d.weight ?? 1), 0);
    const capped = active.filter((d) => (d.maxKw - (allocations.get(d.key) ?? 0)) <= remaining * Math.max(0.01, d.weight ?? 1) / weightTotal + 1e-9);
    if (!capped.length) {
      for (const item of active) {
        const share = remaining * Math.max(0.01, item.weight ?? 1) / weightTotal;
        allocations.set(item.key, (allocations.get(item.key) ?? 0) + share);
      }
      remaining = 0;
      break;
    }
    for (const item of capped) {
      const room = Math.max(0, item.maxKw - (allocations.get(item.key) ?? 0));
      allocations.set(item.key, (allocations.get(item.key) ?? 0) + room);
      remaining -= room;
    }
    active = active.filter((item) => !capped.includes(item));
  }
  return demand.map((item) => {
    const allocatedKw = Math.max(0, Math.min(item.maxKw, allocations.get(item.key) ?? 0));
    const phaseFactor = item.phaseCount === 3 ? Math.sqrt(3) : 1;
    const amps = item.voltageV > 0 ? allocatedKw * 1000 / (item.voltageV * phaseFactor) : 0;
    return { ...item, allocatedKw, amps };
  });
}

function inPeakWindow(start: string | null, end: string | null, now = new Date()) {
  if (!start || !end) return false;
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Kigali", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  if (start <= end) return time >= start && time < end;
  return time >= start || time < end; // peak interval crosses midnight
}

/** Sends OCPP SetChargingProfile limits for active connectors after a session change. */
export async function applySiteLoadProfiles(siteId: string) {
  const site = await prisma.site.findUnique({ where: { id: siteId }, include: { tenant: { select: { id: true } } } });
  if (!site) return { applied: 0, reason: "site-not-found" };
  const peak = inPeakWindow(site.peakHoursStart, site.peakHoursEnd);
  const siteCapacity = peak && site.peakGridCapacityKw !== null ? Number(site.peakGridCapacityKw) : Number(site.maxGridCapacityKw);
  const usableKw = Math.max(0, siteCapacity - Number(site.nonChargerLoadKw));
  const sessions = await prisma.session.findMany({
    where: { siteId, status: "ACTIVE" },
    include: { charger: true, connector: true },
  });
  if (!sessions.length) return { applied: 0, capacityKw: usableKw, peak };
  const allocation = distributeSitePower(usableKw, sessions.map((s) => ({
    key: s.id, maxKw: Math.min(Number(s.connector.maxKw), Number(s.connector.maxKw)),
    phaseCount: s.connector.phaseCount === 3 ? 3 : 1, voltageV: s.connector.voltageV,
    weight: 1,
  })));
  const outcomes = await Promise.allSettled(sessions.map(async (session) => {
    const limit = allocation.find((a) => a.key === session.id)!;
    const profileId = Math.floor(Date.now() / 1000) % 2_000_000_000;
    const result = await remoteCommand(session.charger.chargePointId, "SetChargingProfile", {
      connectorId: session.connector.connectorId,
      csChargingProfiles: {
        chargingProfileId: profileId,
        transactionId: session.ocppTransactionId ?? undefined,
        stackLevel: 1,
        chargingProfilePurpose: session.ocppTransactionId === null ? "TxDefaultProfile" : "TxProfile",
        chargingProfileKind: "Absolute",
        chargingSchedule: {
          duration: 3600,
          startSchedule: new Date().toISOString(),
          chargingRateUnit: "A",
          chargingSchedulePeriod: [{ startPeriod: 0, limit: Math.max(0, Number(limit.amps.toFixed(2))), numberPhases: session.connector.phaseCount }],
        },
      },
    });
    if (result.status !== "Accepted") throw new Error(`SetChargingProfile rejected: ${String(result.status ?? "unknown")}`);
    return { sessionId: session.id, kw: Number(limit.allocatedKw.toFixed(3)), amps: Number(limit.amps.toFixed(2)) };
  }));
  const applied = outcomes.filter((o) => o.status === "fulfilled").length;
  const errors = outcomes.flatMap((o) => o.status === "rejected" ? [o.reason instanceof Error ? o.reason.message : "profile failed"] : []);
  if (errors.length) console.warn("Some OCPP load profiles were not applied", { siteId, errors });
  return { applied, total: sessions.length, capacityKw: usableKw, peak, allocations: outcomes.filter((o): o is PromiseFulfilledResult<{sessionId:string;kw:number;amps:number}> => o.status === "fulfilled").map((o) => o.value), errors };
}
