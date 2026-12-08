export type ReceiptInput = { tin: string; receiptNumber: string; amountRwf: number; taxRwf: number; currency: "RWF"; description: string; phone?: string };
export type ReceiptResult = { mrcCode: string; qrPayload: string; issuedAt: Date; providerReference: string };
export interface EbmVsdService { issueReceipt(input: ReceiptInput): Promise<ReceiptResult> }

export class RraEbmVsdStub implements EbmVsdService {
  async issueReceipt(_input: ReceiptInput): Promise<ReceiptResult> {
    if (!process.env.RRA_EBM_BASE_URL || !process.env.RRA_EBM_VSDC_KEY) {
      throw new Error("RRA EBM 2.1 VSDC is not configured; receipt must remain PENDING and must not be represented as fiscalized.");
    }
    throw new Error("RRA EBM transport is a stub pending RRA sandbox/VSDC integration specifications and certification.");
  }
}
