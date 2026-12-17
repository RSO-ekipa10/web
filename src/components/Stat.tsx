import type { PropsWithChildren, ReactNode } from "react";

interface StatProps {
  label: ReactNode;
  className?: string;
  /** For the value alone, e.g. a status pill. */
  valueClassName?: string;
}

/** One entry of a <dl className="stats">: a label over its value, shown as a tile. */
export function Stat({ label, className, valueClassName, children }: PropsWithChildren<StatProps>) {
  return (
    <div className={className ? `stat ${className}` : "stat"}>
      <dt>{label}</dt>
      <dd className={valueClassName}>{children}</dd>
    </div>
  );
}
