import { useEffect, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { getExchangeRates } from "../../api/payments";
import type { ExchangeRates } from "../../api/payments";
import { formatDate, formatMoney } from "../../lib/format";

/**
 * What the balance is about worth in other currencies. The rates come from outside the platform and are an extra: until
 * they are read, and without them for whatever reason, there is nothing here and no error either.
 */
export function OtherCurrencies({ credits }: { credits: number }) {
  const api = useApi();
  const [known, setKnown] = useState<ExchangeRates | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getExchangeRates(api, controller.signal).then(setKnown, () => undefined);
    return () => controller.abort();
  }, [api]);

  if (known === null || credits === 0) return null;
  const amounts = Object.entries(known.rates).map(([currency, rate]) => formatMoney(currency, credits * rate));
  return (
    <p className="hint stats-note">
      Your balance is about {amounts.join(", ")} at the rates of {formatDate(known.publishedAt)}. For information only: you pay and are paid in euros.
    </p>
  );
}
