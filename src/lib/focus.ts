/** The focus fell back to the page: the control that had it is gone, or was disabled. */
export function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}
