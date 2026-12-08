export type IncidentAlert = { tenantId: string; chargerId: string; chargePointId: string; siteName: string; faultCode: string; detectedAt: Date };

export async function sendIncidentAlert(alert: IncidentAlert): Promise<void> {
  // Production: dispatch through WhatsApp Business Cloud + SMS provider + operator webhook.
  // Do not log phone numbers or access tokens; the event is persisted in IncidentLog first.
  console.warn("INCIDENT_ALERT_STUB", JSON.stringify({ ...alert, detectedAt: alert.detectedAt.toISOString() }));
  const url = process.env.RURA_INCIDENT_WEBHOOK_URL;
  if (url) {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(alert), signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Incident webhook returned ${response.status}`);
  }
}

export async function sendWhatsAppTemplate(_phone: string, _template: string, _parameters: string[]): Promise<void> {
  if (!process.env.WHATSAPP_CLOUD_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
    console.info("WhatsApp adapter not configured; notification queued as a stub.");
    return;
  }
  throw new Error("WhatsApp Cloud transport is a stub until approved template IDs, webhook verification, and production credentials are configured.");
}
