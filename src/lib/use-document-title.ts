import { useEffect } from "react";

const APP_NAME = "Chance";

/** "<page> - Chance" in the tab while the page is shown; screen readers announce the change. */
export function useDocumentTitle(page: string): void {
  useEffect(() => {
    document.title = `${page} - ${APP_NAME}`;
  }, [page]);
}
