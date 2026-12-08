import ChargeClient from "./charge-client";
export default async function ChargePage({ params }: { params: Promise<{ chargerId: string; connectorId: string }> }) {
  const { chargerId, connectorId } = await params;
  return <ChargeClient chargePointId={chargerId} connectorId={Number(connectorId)} />;
}
