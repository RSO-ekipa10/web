import { AMOUNT_MAX } from "../../api/payments";
import type { OrderRequest, SaleRequest, Side } from "../../api/trading";
import { useIdempotencyKey } from "../../lib/use-idempotency-key";
import type { OpenTrade } from "./trade-parts";

// An order or a sale as text and back. The text is what an Idempotency-Key belongs to, and all that a reload leaves.

/** What the forms send: always with its price limit, which the contract leaves optional. */
export type SentOrder = Required<OrderRequest>;
export type SentSale = Required<SaleRequest>;

/** What makes two orders the same one. */
export const orderSignature = (request: SentOrder): string => `${request.side}:${request.amount}:${request.maxAveragePriceMicro}`;

/** What makes two sales the same one. */
export const saleSignature = (request: SentSale): string => `${request.side}:${request.sharesMicro}:${request.minProceedsMicro}`;

function partsOf(signature: string): [Side, number, number] | null {
  const match = /^(YES|NO):([1-9]\d*):([1-9]\d*)$/.exec(signature);
  if (!match) return null;
  const [first, second] = [Number(match[2]), Number(match[3])];
  return Number.isSafeInteger(first) && Number.isSafeInteger(second) ? [match[1] as Side, first, second] : null;
}

/** The order a signature stands for; null for one no form here has sent. */
export function orderOf(signature: string, marketId: string): SentOrder | null {
  const parts = partsOf(signature);
  if (parts === null || parts[1] > AMOUNT_MAX || parts[2] >= 1_000_000) return null;
  return { marketId, side: parts[0], amount: parts[1], maxAveragePriceMicro: parts[2] };
}

export function saleOf(signature: string, marketId: string): SentSale | null {
  const parts = partsOf(signature);
  return parts && { marketId, side: parts[0], sharesMicro: parts[1], minProceedsMicro: parts[2] };
}

/** The requests of an earlier visit whose outcome is open, for a form to offer. */
export function earlierTrades<R>(signatures: string[], marketId: string, read: (signature: string, marketId: string) => R | null): OpenTrade<R>[] {
  return signatures.flatMap((signature) => {
    const request = read(signature, marketId);
    return request === null ? [] : [{ signature, request, error: null }];
  });
}

/** Whether an order or a sale in this market has an open outcome, as the tab's storage has it. */
export function useHasOpenTrade(marketId: string): boolean {
  const buys = useIdempotencyKey(`buy:${marketId}`);
  const sales = useIdempotencyKey(`sell:${marketId}`);
  return earlierTrades(buys.openSignatures(), marketId, orderOf).length > 0 || earlierTrades(sales.openSignatures(), marketId, saleOf).length > 0;
}
