export function allocateSessionSettlement(input: { paidRwf: number; finalCostRwf: number; electricityCostRwf: number; platformCommissionBps: number; hostShareBps: number }) {
  const paid = Math.max(0, Math.floor(input.paidRwf));
  const cost = Math.max(0, Math.floor(input.finalCostRwf));
  const basis = Math.min(paid, cost);
  const electricity = Math.min(basis, Math.max(0, Math.floor(input.electricityCostRwf)));
  const platformFee = Math.min(basis - electricity, Math.floor(basis * Math.max(0, input.platformCommissionBps) / 10_000));
  const remaining = Math.max(0, basis - electricity - platformFee);
  const siteHost = Math.min(remaining, Math.floor(basis * Math.max(0, input.hostShareBps) / 10_000));
  const operatorNet = remaining - siteHost;
  return { electricityReimbursementRwf: electricity, siteHostShareRwf: siteHost, platformFeeRwf: platformFee, operatorNetRwf: operatorNet, amountRefundedRwf: Math.max(0, paid - cost), amountDueRwf: Math.max(0, cost - paid), settlementTotalRwf: electricity + siteHost + platformFee + operatorNet };
}
