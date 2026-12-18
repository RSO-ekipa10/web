// Some browsers read an object address only after the click has returned; revoked at once, the download fails.
const RELEASE_AFTER_MS = 60_000;

/** Hands a file to the browser's downloads under the given name, through a hidden link clicked once. */
export function saveFile(file: Blob, name: string): void {
  const address = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), RELEASE_AFTER_MS);
}
