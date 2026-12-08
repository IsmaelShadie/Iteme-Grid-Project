-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'TENANT_ADMIN', 'SITE_MANAGER', 'FLEET_MANAGER');

-- CreateEnum
CREATE TYPE "ChargerStatus" AS ENUM ('UNKNOWN', 'AVAILABLE', 'PREPARING', 'CHARGING', 'SUSPENDED_EVSE', 'SUSPENDED_EV', 'FINISHING', 'RESERVED', 'UNAVAILABLE', 'FAULTED', 'OFFLINE');

-- CreateEnum
CREATE TYPE "ConnectorType" AS ENUM ('CCS2', 'GB_T', 'TYPE2', 'CHADEMO', 'NACS', 'OTHER');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('AUTHORIZED', 'PENDING', 'STARTING', 'ACTIVE', 'STOPPING', 'COMPLETED', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('MTN_MOMO', 'AIRTEL_MONEY', 'MOCK');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "IntentStatus" AS ENUM ('CREATED', 'PAYMENT_PENDING', 'PAID', 'START_REQUESTED', 'CHARGING', 'COMPLETED', 'EXPIRED', 'FAILED', 'REFUND_PENDING', 'REFUNDED');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'REPORTED_TO_RURA', 'RESOLVED');

-- CreateEnum
CREATE TYPE "FleetWalletTxnType" AS ENUM ('TOP_UP', 'CHARGE_DEBIT', 'REFUND', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "SplitLeg" AS ENUM ('ELECTRICITY_REIMBURSEMENT', 'SITE_HOST_SHARE', 'PLATFORM_FEE', 'OPERATOR_NET');

-- CreateTable
CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" "TenantStatus" NOT NULL DEFAULT 'TRIAL',
    "countryCode" TEXT NOT NULL DEFAULT 'RW',
    "currency" TEXT NOT NULL DEFAULT 'RWF',
    "tin" TEXT,
    "momoProvider" "PaymentProvider",
    "momoSettlementAccount" TEXT,
    "momoCredentialsCiphertext" TEXT,
    "monthlySubscriptionRwf" INTEGER NOT NULL DEFAULT 0,
    "platformCommissionBps" INTEGER NOT NULL DEFAULT 0,
    "vatRateBps" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Site" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "district" TEXT,
    "city" TEXT NOT NULL,
    "province" TEXT,
    "countryCode" TEXT NOT NULL DEFAULT 'RW',
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "ruraLicenseNumber" TEXT,
    "maxGridCapacityKw" DECIMAL(10,3) NOT NULL,
    "electricityCostPerKwhRwf" INTEGER NOT NULL DEFAULT 0,
    "nonChargerLoadKw" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "peakGridCapacityKw" DECIMAL(10,3),
    "hostShareBps" INTEGER NOT NULL DEFAULT 0,
    "publicAccess" BOOLEAN NOT NULL DEFAULT true,
    "peakHoursStart" TEXT,
    "peakHoursEnd" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Charger" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "chargePointId" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "firmwareVersion" TEXT,
    "ocppVersion" TEXT NOT NULL DEFAULT '1.6J',
    "ocppPasswordHash" TEXT,
    "status" "ChargerStatus" NOT NULL DEFAULT 'UNKNOWN',
    "lastHeartbeat" TIMESTAMP(3),
    "uptimePercentage" DECIMAL(5,2) NOT NULL DEFAULT 100,
    "availabilitySince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Charger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Connector" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chargerId" TEXT NOT NULL,
    "connectorId" INTEGER NOT NULL,
    "type" "ConnectorType" NOT NULL,
    "maxKw" DECIMAL(8,3) NOT NULL,
    "phaseCount" INTEGER NOT NULL DEFAULT 3,
    "voltageV" INTEGER NOT NULL DEFAULT 400,
    "tariffPerKwhRwf" INTEGER NOT NULL,
    "status" "ChargerStatus" NOT NULL DEFAULT 'UNKNOWN',
    "errorCode" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Connector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fleet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "externalRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Fleet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FleetWallet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fleetId" TEXT NOT NULL,
    "riderPhone" TEXT NOT NULL,
    "riderPinHash" TEXT NOT NULL,
    "balanceRwf" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FleetWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FleetWalletTransaction" (
    "id" TEXT NOT NULL,
    "fleetWalletId" TEXT NOT NULL,
    "type" "FleetWalletTxnType" NOT NULL,
    "amountRwf" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FleetWalletTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChargingIntent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "chargerId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "driverPhone" TEXT NOT NULL,
    "amountRequestedRwf" INTEGER NOT NULL,
    "estimatedKwh" DECIMAL(10,4) NOT NULL,
    "status" "IntentStatus" NOT NULL DEFAULT 'CREATED',
    "provider" "PaymentProvider" NOT NULL,
    "providerReference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChargingIntent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "chargerId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "intentId" TEXT,
    "fleetId" TEXT,
    "fleetWalletId" TEXT,
    "ocppTransactionId" INTEGER,
    "driverPhone" TEXT NOT NULL,
    "meterStartWh" BIGINT,
    "meterStopWh" BIGINT,
    "kwhDelivered" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "amountPaidRwf" INTEGER NOT NULL DEFAULT 0,
    "amountRefundedRwf" INTEGER NOT NULL DEFAULT 0,
    "amountDueRwf" INTEGER NOT NULL DEFAULT 0,
    "status" "SessionStatus" NOT NULL DEFAULT 'STARTING',
    "startedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeterSample" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "sampledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "energyWh" BIGINT,
    "powerKw" DECIMAL(10,4),
    "voltageV" DECIMAL(8,2),
    "currentA" DECIMAL(8,2),

    CONSTRAINT "MeterSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "intentId" TEXT,
    "sessionId" TEXT,
    "provider" "PaymentProvider" NOT NULL,
    "providerReference" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "amountRwf" INTEGER NOT NULL,
    "refundedRwf" INTEGER NOT NULL DEFAULT 0,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SplitSettlement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "paymentId" TEXT,
    "leg" "SplitLeg" NOT NULL,
    "amountRwf" INTEGER NOT NULL,
    "beneficiaryRef" TEXT,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SplitSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EbmReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "mrcCode" TEXT,
    "qrPayload" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "providerRef" TEXT,
    "issuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EbmReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chargerId" TEXT NOT NULL,
    "faultCode" TEXT NOT NULL,
    "description" TEXT,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reportedToRuraAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "notificationStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "ruraReference" TEXT,

    CONSTRAINT "IncidentLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChargerStatusEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chargerId" TEXT NOT NULL,
    "status" "ChargerStatus" NOT NULL,
    "source" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChargerStatusEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OcppCommand" (
    "id" TEXT NOT NULL,
    "chargePointId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "OcppCommand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_SiteManagers" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_SiteManagers_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_FleetManagers" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_FleetManagers_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

-- CreateIndex
CREATE INDEX "Tenant_status_idx" ON "Tenant"("status");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_tenantId_role_idx" ON "User"("tenantId", "role");

-- CreateIndex
CREATE INDEX "Site_tenantId_city_idx" ON "Site"("tenantId", "city");

-- CreateIndex
CREATE UNIQUE INDEX "Site_tenantId_name_key" ON "Site"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Charger_chargePointId_key" ON "Charger"("chargePointId");

-- CreateIndex
CREATE INDEX "Charger_tenantId_siteId_status_idx" ON "Charger"("tenantId", "siteId", "status");

-- CreateIndex
CREATE INDEX "Charger_lastHeartbeat_idx" ON "Charger"("lastHeartbeat");

-- CreateIndex
CREATE INDEX "Connector_tenantId_status_idx" ON "Connector"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Connector_chargerId_connectorId_key" ON "Connector"("chargerId", "connectorId");

-- CreateIndex
CREATE UNIQUE INDEX "Fleet_tenantId_name_key" ON "Fleet"("tenantId", "name");

-- CreateIndex
CREATE INDEX "FleetWallet_tenantId_riderPhone_idx" ON "FleetWallet"("tenantId", "riderPhone");

-- CreateIndex
CREATE UNIQUE INDEX "FleetWallet_fleetId_riderPhone_key" ON "FleetWallet"("fleetId", "riderPhone");

-- CreateIndex
CREATE UNIQUE INDEX "FleetWalletTransaction_reference_key" ON "FleetWalletTransaction"("reference");

-- CreateIndex
CREATE INDEX "FleetWalletTransaction_fleetWalletId_createdAt_idx" ON "FleetWalletTransaction"("fleetWalletId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChargingIntent_providerReference_key" ON "ChargingIntent"("providerReference");

-- CreateIndex
CREATE UNIQUE INDEX "ChargingIntent_idempotencyKey_key" ON "ChargingIntent"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ChargingIntent_tenantId_status_createdAt_idx" ON "ChargingIntent"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ChargingIntent_chargerId_status_idx" ON "ChargingIntent"("chargerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Session_intentId_key" ON "Session"("intentId");

-- CreateIndex
CREATE INDEX "Session_tenantId_status_createdAt_idx" ON "Session"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Session_siteId_startedAt_idx" ON "Session"("siteId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Session_chargerId_ocppTransactionId_key" ON "Session"("chargerId", "ocppTransactionId");

-- CreateIndex
CREATE INDEX "MeterSample_sessionId_sampledAt_idx" ON "MeterSample"("sessionId", "sampledAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_intentId_key" ON "Payment"("intentId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_providerReference_key" ON "Payment"("providerReference");

-- CreateIndex
CREATE INDEX "Payment_tenantId_status_createdAt_idx" ON "Payment"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "SplitSettlement_tenantId_leg_settledAt_idx" ON "SplitSettlement"("tenantId", "leg", "settledAt");

-- CreateIndex
CREATE INDEX "SplitSettlement_sessionId_idx" ON "SplitSettlement"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "EbmReceipt_sessionId_key" ON "EbmReceipt"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "EbmReceipt_receiptNumber_key" ON "EbmReceipt"("receiptNumber");

-- CreateIndex
CREATE INDEX "EbmReceipt_tenantId_issuedAt_idx" ON "EbmReceipt"("tenantId", "issuedAt");

-- CreateIndex
CREATE INDEX "IncidentLog_tenantId_status_detectedAt_idx" ON "IncidentLog"("tenantId", "status", "detectedAt");

-- CreateIndex
CREATE INDEX "IncidentLog_chargerId_detectedAt_idx" ON "IncidentLog"("chargerId", "detectedAt");

-- CreateIndex
CREATE INDEX "ChargerStatusEvent_chargerId_occurredAt_idx" ON "ChargerStatusEvent"("chargerId", "occurredAt");

-- CreateIndex
CREATE INDEX "ChargerStatusEvent_tenantId_occurredAt_idx" ON "ChargerStatusEvent"("tenantId", "occurredAt");

-- CreateIndex
CREATE INDEX "OcppCommand_chargePointId_status_createdAt_idx" ON "OcppCommand"("chargePointId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "_SiteManagers_B_index" ON "_SiteManagers"("B");

-- CreateIndex
CREATE INDEX "_FleetManagers_B_index" ON "_FleetManagers"("B");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Site" ADD CONSTRAINT "Site_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Charger" ADD CONSTRAINT "Charger_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Charger" ADD CONSTRAINT "Charger_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fleet" ADD CONSTRAINT "Fleet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetWallet" ADD CONSTRAINT "FleetWallet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetWallet" ADD CONSTRAINT "FleetWallet_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "Fleet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetWalletTransaction" ADD CONSTRAINT "FleetWalletTransaction_fleetWalletId_fkey" FOREIGN KEY ("fleetWalletId") REFERENCES "FleetWallet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargingIntent" ADD CONSTRAINT "ChargingIntent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargingIntent" ADD CONSTRAINT "ChargingIntent_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargingIntent" ADD CONSTRAINT "ChargingIntent_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargingIntent" ADD CONSTRAINT "ChargingIntent_connectorId_fkey" FOREIGN KEY ("connectorId") REFERENCES "Connector"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_connectorId_fkey" FOREIGN KEY ("connectorId") REFERENCES "Connector"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "ChargingIntent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "Fleet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_fleetWalletId_fkey" FOREIGN KEY ("fleetWalletId") REFERENCES "FleetWallet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterSample" ADD CONSTRAINT "MeterSample_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "ChargingIntent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SplitSettlement" ADD CONSTRAINT "SplitSettlement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SplitSettlement" ADD CONSTRAINT "SplitSettlement_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SplitSettlement" ADD CONSTRAINT "SplitSettlement_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EbmReceipt" ADD CONSTRAINT "EbmReceipt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EbmReceipt" ADD CONSTRAINT "EbmReceipt_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentLog" ADD CONSTRAINT "IncidentLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentLog" ADD CONSTRAINT "IncidentLog_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargerStatusEvent" ADD CONSTRAINT "ChargerStatusEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargerStatusEvent" ADD CONSTRAINT "ChargerStatusEvent_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SiteManagers" ADD CONSTRAINT "_SiteManagers_A_fkey" FOREIGN KEY ("A") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SiteManagers" ADD CONSTRAINT "_SiteManagers_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_FleetManagers" ADD CONSTRAINT "_FleetManagers_A_fkey" FOREIGN KEY ("A") REFERENCES "Fleet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_FleetManagers" ADD CONSTRAINT "_FleetManagers_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

