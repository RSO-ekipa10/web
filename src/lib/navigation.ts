/** Only http and https may be opened as a payment page: a javascript: or data: address from a bad answer runs here. */
export function isSafeCheckoutUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" || url.protocol === "http:";
}

/** Leaves the app for another site. Its own module so tests can stub it; jsdom cannot navigate away. */
export function goToExternal(url: string): void {
  window.location.assign(url);
}

/** Loads the page again, for one whose session is another by now. */
export function reloadPage(): void {
  window.location.reload();
}
