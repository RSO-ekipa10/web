import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { copyShown } from "../lib/clipboard";

interface OneTimeCodeProps {
  /** The heading, e.g. "Invite code". */
  title: string;
  code: string;
  /** What the buttons call it. */
  what?: "code" | "link";
  /** What the code gives and until when. */
  children?: ReactNode;
  /** One more button, next to the copy button. */
  action?: ReactNode;
  onDismiss: () => void;
}

/**
 * A secret the service answers with only once (it keeps a hash). The heading takes the focus when the box opens, so a
 * screen reader starts reading here; after "saved" the code is gone from the page for good.
 */
export function OneTimeCode({ title, code, what = "code", children, action, onDismiss }: OneTimeCodeProps) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState<"no" | "yes" | "refused">("no");

  useEffect(() => heading.current?.focus(), []);

  const copy = async () => setCopied((await copyShown(code, shown.current)) ? "yes" : "refused");

  return (
    <section className="card notice-box" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p>
        <strong>Save it now: it is shown only this once.</strong> Pass it on to whoever needs it; the service cannot show it again.
      </p>
      <p>
        <code ref={shown} className="code-value" data-testid="one-time-code">
          {code}
        </code>
      </p>
      {children}
      <div className="actions">
        <button type="button" className="button" onClick={() => void copy()}>
          Copy the {what}
        </button>
        {action}
        <button type="button" className="button button-quiet" onClick={onDismiss}>
          I have saved it
        </button>
      </div>
      <p role="status" className="status">
        {copied === "yes" ? "Copied." : null}
        {copied === "refused" ? `The browser did not let the page copy it. Select the ${what} and copy it yourself.` : null}
      </p>
    </section>
  );
}
