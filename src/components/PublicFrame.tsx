import type { PropsWithChildren } from "react";
import { BrandMark } from "./Icon";

/** Pages shown without a session: the name of the app above the page, no menu. */
export function PublicFrame({ children }: PropsWithChildren) {
  return (
    <>
      <header className="topbar">
        <div className="topbar-bar">
          <span className="brand">
            <BrandMark />
            <span>Chance</span>
          </span>
        </div>
      </header>
      <main id="main" className="content content-narrow">
        {children}
      </main>
    </>
  );
}
