import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/** The focus fell back to the page: the control that had it is gone, or was disabled. */
export function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/**
 * A button that is off while its request runs loses the focus to the page. When `busy` ends, the control takes it back,
 * unless the user moved it somewhere else meanwhile.
 */
export function useFocusBack(busy: boolean, control: RefObject<HTMLElement | null>): void {
  const wasBusy = useRef(busy);
  useEffect(() => {
    const ended = wasBusy.current && !busy;
    wasBusy.current = busy;
    if (ended && focusLost()) control.current?.focus();
  }, [busy, control]);
}
