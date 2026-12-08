-- Store only a hash of the short-lived OCPP authorization tag.
ALTER TABLE "ChargingIntent" ADD COLUMN "ocppIdTagHash" TEXT;
CREATE UNIQUE INDEX "ChargingIntent_ocppIdTagHash_key" ON "ChargingIntent"("ocppIdTagHash");
