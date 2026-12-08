# Iteme Grid Rwanda CPMS — architecture notes

## Process boundaries

- **Next.js 16 App Router** serves the public QR charging PWA, tenant dashboard, login/logout, and HTTP APIs.
- **OCPP CSMS process** (`src/ocpp/server.ts`) is a separate WebSocket listener. Run it independently so long-lived charger sockets are not tied to Next request workers.
- **PostgreSQL / Prisma** holds durable tenant, charger, transaction, payment, event, incident, receipt, and ledger records.
- **Redis** carries short-lived presence/heartbeat data, connector session locks, command pub/sub, and rate limits. Durable command outbox/retry is a production follow-up; this starter uses `OcppCommand` audit rows plus Redis request/reply.

## Scan-to-charge sequence

1. Charger QR points to `/charge/{chargePointId}/{connectorId}`.
2. Page calls `POST /api/scan/quote`; API confirms public site, tenant active, connector and charger availability, no active session/Redis lock, and returns tariff.
3. Driver chooses RWF prepaid amount, phone, MTN MoMo/Airtel Money. `POST /api/scan/pay` validates Rwandan phone, validates operator's enabled provider, rate-limits IP and phone, and reserves a unique idempotency key before calling the payment adapter.
4. A provider-confirmed callback calls signed `POST /api/payments/webhook`. The local simulator can sign a `demo:true` callback only while `PAYMENT_MODE=mock`.
5. Callback marks payment captured, changes intent to `START_REQUESTED`, and sends OCPP `RemoteStartTransaction` through Redis to the CSMS socket. A paid callback by itself does not mean the charger accepted.
6. OCPP `StartTransaction` atomically creates the session and per-connector Redis lock. `MeterValues` updates energy/power. When metered cost reaches prepaid amount, server requests `RemoteStopTransaction` to reduce overspend risk.
7. `StopTransaction` calculates actual cost, unused refund / any amount due, four balanced ledger attribution legs (electricity reimbursement, host share, platform fee, operator net; not payment-provider payouts), and creates an EBM receipt record as `PENDING`.
8. RRA EBM adapter must return a valid MRC/QR before receipt state changes to `ISSUED`. The PWA polls `/api/scan/status/{intentId}` using the entered phone.

## Tenant and authorization boundary

- Each tenant-owned domain row includes `tenantId`; dashboards derive scope only from a verified HS256 JWT in an HttpOnly SameSite cookie or bearer token, never request JSON.
- `SUPER_ADMIN` can aggregate all tenants. Tenant admins are scoped to their tenant. Site managers are restricted to assigned site IDs. Fleet managers are restricted to assigned fleets and the sites those fleets have used.
- OCPP identities bind to globally unique `chargePointId` with per-charger bcrypt password hash; production must use TLS/WSS, rotate credentials, and issue unique credentials per physical station.
- Payment provider account ciphertext uses AES-256-GCM helper and `TENANT_CREDENTIALS_KEY` (base64 32 bytes). Provider adapters receive only the matching tenant's decrypted settings. Never log credential values.

## Load management / uptime / incidents

- `distributeSitePower` uses weighted max-min allocation, caps each connector at its rating, converts kW to current, and keeps the site budget within peak or normal capacity minus configured non-charger load.
- `applySiteLoadProfiles` sends OCPP 1.6J `SetChargingProfile` for active transactions after session start/stop. Hardware-specific behavior and grid-meter integration still need field validation.
- Uptime is computed from observed persisted charger state transitions; unobserved history is not fabricated. Below-97% public-site alerts are generated after at least 24 hours of observation. Heartbeat timeouts, Faulted, and Unavailable states create incident rows with detection timestamps; configured webhook success is timestamped, and pending reports are retried.
- These outputs are operational estimates and an integration hook, **not** a legal interpretation, regulatory filing receipt, RURA certification, or proof that asserted 2026 requirements apply. Confirm thresholds, reporting channels, and effective rules with RURA/local counsel.

## Integrations and explicit limits

- `MockMobileMoney` never moves money. MTN MoMo and Airtel adapter methods intentionally fail closed after checking tenant configuration; provider HTTP, callbacks, disbursement/refund, reconciliation and certification remain unimplemented.
- `RraEbmVsdStub` cannot issue a fiscal receipt; it leaves records pending. WhatsApp template sending and RURA webhook are configurable hooks, not certified connections.
- OCPP 1.6J handlers are implemented for the requested flow and selected ancillary calls. Verify conformance against physical charger brands, OCPP security profiles, reconnect behavior, clock drift, edge cases and a third-party protocol test suite before deployment.
