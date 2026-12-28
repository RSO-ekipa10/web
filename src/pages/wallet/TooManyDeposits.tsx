import { useEffect, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { getDeposit, recallDeposit } from "../../api/payments";
import { formatAmount } from "../../lib/format";
import { isSafeCheckoutUrl } from "../../lib/navigation";

/**
 * What to do when payments takes no further deposit until an open one ends. payments has no list of them, so the page
 * can lead to the one this tab started last and to no other.
 */
export function TooManyDeposits() {
  const api = useApi();
  const [open, setOpen] = useState<{ amount: number; checkoutUrl: string } | null>(null);

  useEffect(() => {
    const id = recallDeposit();
    if (id === null) return;
    const controller = new AbortController();
    getDeposit(api, id, controller.signal).then(
      ({ status, amount, checkoutUrl }) => {
        if (status === "pending" && checkoutUrl !== null && isSafeCheckoutUrl(checkoutUrl)) setOpen({ amount, checkoutUrl });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api]);

  return (
    <>
      <p>You were not charged. Pay or cancel a deposit that is still open, or wait: one that is not paid ends by itself after 30 minutes.</p>
      {open ? (
        <p>
          <a href={open.checkoutUrl}>Go on with the deposit of {formatAmount(open.amount)}</a>
        </p>
      ) : null}
    </>
  );
}
