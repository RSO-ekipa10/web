import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

interface OneTimeCodeProps {
  /** The heading, e.g. "Invite code". */
  title: string;
  code: string;
  /** What the code gives and until when. */
  children?: ReactNode;
  onDismiss: () => void;
}

/**
 * A secret the service answers with only once (it keeps a hash). The heading takes the focus when the box opens, so a
 * screen reader starts reading here; after "saved" the code is gone from the page for good.
 */
export function OneTimeCode({ title, code, children, onDismiss }: OneTimeCodeProps) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<"no" | "yes" | "refused">("no");

  useEffect(() => heading.current?.focus(), []);

  function copy() {
    navigator.clipboard.writeText(code).then(
      () => setCopied("yes"),
      () => setCopied("refused"),
    );
  }

  return (
    <section className="card notice-box" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p>
        <strong>Save it now: it is shown only this once.</strong> Pass it on to whoever needs it; the service cannot show it again.
      </p>
      <p>
        <code className="code-value" data-testid="one-time-code">
          {code}
        </code>
      </p>
      {children}
      <div className="actions">
        <button type="button" className="button" onClick={copy}>
          Copy the code
        </button>
        <button type="button" className="button button-quiet" onClick={onDismiss}>
          I have saved it
        </button>
      </div>
      <p role="status" className="status">
        {copied === "yes" ? "Copied." : null}
        {copied === "refused" ? "The browser did not let the page copy it. Select the code and copy it yourself." : null}
      </p>
    </section>
  );
}
