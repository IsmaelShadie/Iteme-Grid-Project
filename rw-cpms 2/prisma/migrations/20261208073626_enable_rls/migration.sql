-- Enable RLS without policies so Supabase anon/authenticated API roles are denied by default.
-- The trusted CPMS backend connects through Prisma using a privileged database role.
ALTER TABLE public."Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Site" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Charger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Connector" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Fleet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."FleetWallet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."FleetWalletTransaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ChargingIntent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MeterSample" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SplitSettlement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."EbmReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."IncidentLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ChargerStatusEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OcppCommand" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_SiteManagers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_FleetManagers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
