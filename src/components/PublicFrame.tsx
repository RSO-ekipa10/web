import type { PropsWithChildren } from "react";

/** Pages shown without a session: the name of the app above the page, no menu. */
export function PublicFrame({ children }: PropsWithChildren) {
  return (
    <>
      <header className="topbar">
        <span className="brand">Chance</span>
      </header>
      <main id="main" className="content content-narrow">
        {children}
      </main>
    </>
  );
}
