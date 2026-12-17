/**
 * The realm asks for the password before the organization, so nobody who only knows a username learns the user's
 * organizations. The first token of a member of several therefore names none; one more sign-in in the same session
 * shows the identity provider's picker without asking for the password again. It is asked once per user and tab, so
 * coming back from the picker without a choice does not loop.
 */
const ASKED_KEY = "chance.organization-picker-asked";

export function pickerAskedFor(userId: string): boolean {
  try {
    return sessionStorage.getItem(ASKED_KEY) === userId;
  } catch {
    // Storage turned off: never ask, or every page load would ask again.
    return true;
  }
}

export function rememberPickerAsked(userId: string): void {
  try {
    sessionStorage.setItem(ASKED_KEY, userId);
  } catch {
    // Nothing to keep; pickerAskedFor already answers true without storage.
  }
}

export function forgetPickerAsked(): void {
  try {
    sessionStorage.removeItem(ASKED_KEY);
  } catch {
    // Nothing was kept.
  }
}
