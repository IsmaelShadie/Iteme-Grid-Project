# Iteme Grid Rwanda CPMS — foundation

A separate TypeScript foundation alongside the earlier Python demo. Includes the Prisma multi-tenant data model, a real OCPP 1.6J JSON/WebSocket CSMS, QR scan-to-charge PWA/API, tenant-scoped dashboard API, and a virtual charger/payment simulator.

## Included

- PostgreSQL + Prisma schema with tenant scoping, RWF ledgers, fleet wallets, sessions, status/uptime history, incidents, and EBM receipt state.
- OCPP 1.6J WebSocket endpoint at `/ocpp/{chargePointId}`. Handles BootNotification, Heartbeat, StatusNotification, MeterValues, StartTransaction, StopTransaction, plus RemoteStartTransaction and RemoteStopTransaction commands.
- Public scan page `/charge/{chargePointId}/{connectorId}` and APIs:
  - `POST /api/scan/quote`
  - `POST /api/scan/pay`
  - `GET /api/scan/status/{intentId}?phone=...`
  - Signed `POST /api/payments/webhook` which only starts a session after payment confirmation. It issues a random, one-time OCPP `idTag` (20-character OCPP 1.6 limit), stores only its SHA-256 hash, and binds it to the paid intent, charger, connector, and expiry.
- `GET /api/tenants/overview` with signed JWT/HttpOnly-cookie roles and tenant scoping; `POST /api/auth/login`, `POST /api/auth/logout`.
- Simulated mobile-money collection and mock refunds; MTN MoMo, Airtel Money, RRA EBM/VSDC, WhatsApp, and RURA webhook adapters fail closed / remain explicit stubs until operator credentials and sandbox certification exist.
- Rate-limited public quote/payment and login routes. Phone numbers and rider PINs are never used as plain Redis keys or stored as clear-text PINs.

## Local run

Requirements: Node 20+, Docker Compose, and npm.

```bash
cp .env.example .env
# Set AUTH_JWT_SECRET to a random secret of at least 32 characters.
docker compose up -d
npm install
npm run db:generate
npm run db:migrate -- --name init
npm run db:seed
```

Run each service in a separate terminal:

```bash
npm run dev
npm run ocpp
```

Then, while `PAYMENT_MODE=mock` and both services are running:

```bash
npm run simulate
```

The simulator uses `IG-DEMO-001`, connector 1, and seeded credentials by default. It connects over OCPP, sends Boot/Heartbeat/Status, requests a simulated RWF payment, signs a local demo webhook, answers RemoteStartTransaction, streams MeterValues, and sends StopTransaction. No real mobile money is collected.

Dashboard demo credentials (seed only): `operator@itemegrid.demo` / `ChangeMe-123!`. Set `DEMO_PASSWORD` before seeding and change it before sharing; never use demo credentials in production.

## Security and protocol notes

- OCPP Basic Auth is checked against the charger's bcrypt password hash. Set `OCPP_ALLOW_INSECURE_LOCAL=true` only for isolated local experiments; it is never accepted in production. Terminate TLS at a trusted reverse proxy and expose only `wss://` to physical chargers.
- OCPP `Authorize` now rejects unknown, expired, wrong-charger, wrong-connector, unpaid, or already-consumed QR start tags. `StartTransaction` atomically consumes the one-time tag. Fleet RFID authorization is not implemented yet.
- The internal command channel uses Redis pub/sub and per-command response channels. Redis is required for cross-process RemoteStart; the in-memory simulator is not a production command queue.
- `AUTH_JWT_SECRET` must be at least 32 characters. Login sets an HttpOnly, SameSite=Lax cookie. Add deployment-specific CSRF defenses, trusted-proxy/IP configuration, MFA, audit retention, secrets vaulting, and security review before production.
- Multi-tenant routes derive tenant scope from a signed session; never trust `tenantId` supplied in request JSON.
- Payment callbacks require HMAC `x-iteme-signature`. The shared local secret is only for simulation. Implement provider-specific signature verification, replay protection, callback allowlists, and reconciliation before live payments.
- EBM receipt remains `PENDING` unless a real provider returns an issued MRC/QR. This build does not issue an RRA fiscal receipt.
- Uptime is a rolling 30-day estimate derived from received OCPP status transitions. It is not a regulatory attestation. The webhook env is a transport stub, not proof of RURA submission or compliance with any regulation.

## Configuration boundaries / production work remaining

Before pilot or sale as a live CPMS: verify current RURA legal requirements with counsel/regulator (including the asserted 2026/97%/one-hour rules), obtain charger interoperability tests for each physical model, set tenant-specific payment-provider accounts, pass MTN/Airtel sandbox and production certification, verify refunds/disbursement, onboard and certify the RRA EBM VSDC flow, validate tax/commission treatment with local accountants, add a durable job queue/outbox, TLS/monitoring/backups/restore drills, penetration test, privacy notice and retention policy, and operations/SLA procedures.

The generated Prisma schema is the source of truth for the new CPMS. It is not connected to the existing Flask/SQLite demo database.

## Cloud provisioning status (2026-12-07)

- Supabase project `Iteme Grid CPMS` (`xbdamttvsesvyaawrpfa`) was created separately in `eu-west-1`. Database and pooler health were verified.
- Initial Prisma schema and RLS migrations are versioned under `prisma/migrations/`. The 19 CPMS tables, 38 foreign keys, and migration records were verified in the new project. RLS is enabled on the app tables with no Supabase API policies; anonymous/authenticated API access is denied by default. The trusted Prisma backend must use a privileged database role. Application tenant scoping remains required; RLS is not yet tenant-context-aware.
- Vercel project `iteme-grid-cpms` (`prj_cFcEQ5PK527A3VDthE37aXo3TXjW`) exists in the connected Hobby team but has no Git source, environment variables, or deployment yet.
- Do not commit or paste database/provider secrets. Set production secrets directly in the relevant provider dashboards. Redis and the persistent OCPP VPS remain unprovisioned; real MoMo, EBM, WhatsApp, and RURA integrations remain stubs pending credentials and verification.
