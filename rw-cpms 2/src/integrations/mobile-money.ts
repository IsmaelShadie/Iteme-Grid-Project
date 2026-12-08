export type CollectionRequest = { tenantId: string; phone: string; amountRwf: number; reference: string; description: string };
export type CollectionResult = { providerReference: string; status: "PENDING" | "AUTHORIZED"; demo: boolean };
export type RefundRequest = { tenantId: string; providerReference: string; amountRwf: number; reason: string };
export type OperatorProviderConfig = { settlementAccount?: string | null; credentials: Record<string, string> };

export interface MobileMoneyProvider {
  readonly name: "MTN_MOMO" | "AIRTEL_MONEY" | "MOCK";
  requestCollection(input: CollectionRequest): Promise<CollectionResult>;
  refund(input: RefundRequest): Promise<CollectionResult>;
}

/** Local adapter only. It never represents a real payment; enable real providers only after sandbox certification and secret setup. */
export class MockMobileMoney implements MobileMoneyProvider {
  readonly name = "MOCK" as const;
  async requestCollection(input: CollectionRequest): Promise<CollectionResult> {
    return { providerReference: `MOCK-${input.reference}`, status: "PENDING", demo: true };
  }
  async refund(input: RefundRequest): Promise<CollectionResult> {
    return { providerReference: `MOCK-REFUND-${input.providerReference}-${input.amountRwf}`, status: "AUTHORIZED", demo: true };
  }
}

export class MtnMomoAdapter implements MobileMoneyProvider {
  readonly name = "MTN_MOMO" as const;
  constructor(private readonly config: OperatorProviderConfig) {}
  async requestCollection(_input: CollectionRequest): Promise<CollectionResult> {
    if (!this.config.settlementAccount || !this.config.credentials.subscriptionKey || !this.config.credentials.apiUser || !this.config.credentials.apiKey) {
      throw new Error("This tenant's MTN MoMo merchant configuration is incomplete. Set its own settlement account and encrypted sandbox credentials.");
    }
    // Intentionally fails closed: do not suggest real support until regional sandbox, callbacks, and production certification are complete.
    throw new Error("MTN MoMo transport is a stub pending this operator's sandbox credentials, callback-signature validation, and certification.");
  }
  async refund(_input: RefundRequest): Promise<CollectionResult> {
    if (!this.config.settlementAccount || !this.config.credentials.disbursementApiKey) throw new Error("This tenant's MTN disbursement/refund credentials are not configured.");
    throw new Error("MTN MoMo disbursement transport is a stub pending operator sandbox testing and approval.");
  }
}

export class AirtelMoneyAdapter implements MobileMoneyProvider {
  readonly name = "AIRTEL_MONEY" as const;
  constructor(private readonly config: OperatorProviderConfig) {}
  async requestCollection(_input: CollectionRequest): Promise<CollectionResult> {
    if (!this.config.settlementAccount || !this.config.credentials.clientId || !this.config.credentials.clientSecret) {
      throw new Error("This tenant's Airtel Money merchant configuration is incomplete. Set its own settlement account and encrypted credentials.");
    }
    throw new Error("Airtel Money transport is a stub pending this operator's sandbox credentials, callback-signature validation, and certification.");
  }
  async refund(_input: RefundRequest): Promise<CollectionResult> {
    if (!this.config.settlementAccount || !this.config.credentials.disbursementClientSecret) throw new Error("This tenant's Airtel disbursement/refund credentials are not configured.");
    throw new Error("Airtel Money disbursement transport is a stub pending operator sandbox testing and approval.");
  }
}

export function getMobileMoneyProvider(provider: "MTN_MOMO" | "AIRTEL_MONEY" | "MOCK", config?: OperatorProviderConfig): MobileMoneyProvider {
  if (process.env.PAYMENT_MODE !== "live") return new MockMobileMoney();
  if (provider === "MTN_MOMO") return new MtnMomoAdapter(config ?? { credentials: {} });
  if (provider === "AIRTEL_MONEY") return new AirtelMoneyAdapter(config ?? { credentials: {} });
  throw new Error("MOCK provider is not valid when PAYMENT_MODE=live.");
}
