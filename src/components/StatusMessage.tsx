import type { PropsWithChildren } from "react";

/** Work in progress, announced politely: role "status" leaves the focus where it is. */
export function StatusMessage({ children }: PropsWithChildren) {
  return (
    <p role="status" className="status status-busy">
      {children}
    </p>
  );
}
