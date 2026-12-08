import assert from "node:assert/strict";
import { distributeSitePower } from "../src/ocpp/load-management";
import { allocateSessionSettlement } from "../src/lib/settlements";

const threeEqual = distributeSitePower(18, ["a","b","c"].map((key) => ({ key, maxKw: 11, phaseCount: 3 as const, voltageV: 400 })));
assert.ok(threeEqual.reduce((sum, x) => sum + x.allocatedKw, 0) <= 18.000001, "must not exceed site cap");
assert.ok(threeEqual.every((x) => Math.abs(x.allocatedKw - 6) < 0.0001), "equal demand receives fair equal share");
assert.ok(Math.abs(threeEqual[0].amps - 8.66) < 0.02, "three-phase kW converts to line current");
const capped = distributeSitePower(16, [
  { key:"small", maxKw:4, phaseCount:1, voltageV:230 },
  { key:"large-a", maxKw:11, phaseCount:3, voltageV:400 },
  { key:"large-b", maxKw:11, phaseCount:3, voltageV:400 },
]);
assert.ok(capped.find(x=>x.key==="small")!.allocatedKw <= 4.00001, "connector max is respected");
assert.ok(capped.reduce((sum,x)=>sum+x.allocatedKw,0) <= 16.00001, "weighted/capped set remains under site limit");
assert.deepEqual(distributeSitePower(0, [{key:"x",maxKw:7.2,phaseCount:1,voltageV:230}])[0].amps, 0);
const split = allocateSessionSettlement({ paidRwf: 10000, finalCostRwf: 8000, electricityCostRwf: 3000, platformCommissionBps: 500, hostShareBps: 1500 });
assert.equal(split.amountRefundedRwf, 2000);
assert.equal(split.amountDueRwf, 0);
assert.equal(split.settlementTotalRwf, 8000);
assert.equal(split.electricityReimbursementRwf + split.siteHostShareRwf + split.platformFeeRwf + split.operatorNetRwf, 8000);
const overrun = allocateSessionSettlement({ paidRwf: 1000, finalCostRwf: 1200, electricityCostRwf: 800, platformCommissionBps: 500, hostShareBps: 1500 });
assert.equal(overrun.amountDueRwf, 200);
assert.equal(overrun.settlementTotalRwf, 1000);
console.log("Load manager and settlement tests passed (cap, fair sharing, current conversion, ledger balance, refund, amount due).");
