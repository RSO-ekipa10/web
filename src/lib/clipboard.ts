/**
 * Copies a text the page shows in `shown`. A browser has no Clipboard API on a page without HTTPS, and may refuse it on
 * any other; then the text is selected and copied with the old command. False leaves it selected, for the reader to copy.
 */
export async function copyShown(text: string, shown: Element | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const selection = getSelection();
    if (shown === null || selection === null) return false;
    selection.selectAllChildren(shown);
    return typeof document.execCommand === "function" && document.execCommand("copy");
  }
}
