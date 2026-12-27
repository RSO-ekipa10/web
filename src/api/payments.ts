import type { ApiClient, ApiResponse } from "./types";

// Requests and answers of the payments service; contracts/payments.openapi.yaml is the truth.

/** Credits are whole euro cents, the same integer in every service. */
export const AMOUNT_MIN = 1;
export const AMOUNT_MAX = 1_000_000;

export type DepositStatus = "pending" | "succeeded" | "failed";
export type DepositFailureReason = "declined" | "expired" | "provider_unavailable";

export interface Deposit {
  id: string;
  userId: string;
  amount: number;
  status: DepositStatus;
  /** The provider's payment page; null while the provider has not answered. */
  checkoutUrl: string | null;
  failureReason: DepositFailureReason | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type WithdrawalStatus = "requested" | "debited" | "paid_out" | "rejected" | "failed" | "refunded";
export type WithdrawalReason = "insufficient_credits" | "trading_unavailable" | "forced" | "declined" | "payout_lost";

export interface Withdrawal {
  id: string;
  userId: string;
  amount: number;
  status: WithdrawalStatus;
  reason: WithdrawalReason | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export const isFinalDeposit = (deposit: Deposit): boolean => deposit.status !== "pending";

// "failed" is not the end: trading refunds the credits and the withdrawal moves on to "refunded".
const FINAL_WITHDRAWAL: readonly WithdrawalStatus[] = ["paid_out", "rejected", "refunded"];
export const isFinalWithdrawal = (withdrawal: Withdrawal): boolean => FINAL_WITHDRAWAL.includes(withdrawal.status);

/** 201 for a new deposit, 200 when the key and body repeat an earlier one; the caller needs the deposit either way. */
export const createDeposit = (api: ApiClient, amount: number, idempotencyKey: string): Promise<ApiResponse<Deposit>> =>
  api.request<Deposit>("/v1/deposits", { method: "POST", body: { amount }, idempotencyKey });

export const getDeposit = (api: ApiClient, id: string, signal?: AbortSignal): Promise<Deposit> =>
  api.get<Deposit>(`/v1/deposits/${encodeURIComponent(id)}`, undefined, signal);

/** 202 while under way, 200 when the same key already reached an end. */
export const createWithdrawal = (api: ApiClient, amount: number, idempotencyKey: string): Promise<ApiResponse<Withdrawal>> =>
  api.request<Withdrawal>("/v1/withdrawals", { method: "POST", body: { amount }, idempotencyKey });

export const getWithdrawal = (api: ApiClient, id: string, signal?: AbortSignal): Promise<Withdrawal> =>
  api.get<Withdrawal>(`/v1/withdrawals/${encodeURIComponent(id)}`, undefined, signal);

export interface ExchangeRates {
  base: "EUR";
  /** How much of each currency one euro buys. */
  rates: Record<string, number>;
  /** The day of the rates. */
  publishedAt: string;
}

/** 404 while payments has no current ones. */
export const getExchangeRates = (api: ApiClient, signal?: AbortSignal): Promise<ExchangeRates> => api.get<ExchangeRates>("/v1/exchange-rates", undefined, signal);

/** The tab's memory of the deposit being paid, across the trip to the provider's page and back. */
export const PENDING_DEPOSIT_KEY = "chance.pending-deposit";

export function rememberDeposit(id: string): void {
  try {
    sessionStorage.setItem(PENDING_DEPOSIT_KEY, id);
  } catch {
    // Storage turned off: the return page says it cannot tell which deposit it was.
  }
}

export function recallDeposit(): string | null {
  try {
    return sessionStorage.getItem(PENDING_DEPOSIT_KEY);
  } catch {
    return null;
  }
}
