import { useCallback, useState } from "react";
import { useAuth } from "./AuthContext";
import type { AuthContextValue } from "./AuthContext";

/** login() for a button. The browser leaves the page when it works; `failed` says that it could not even start. */
export function useSignIn() {
  const { login } = useAuth();
  const [failed, setFailed] = useState(false);
  const signIn = useCallback(
    (...how: Parameters<AuthContextValue["login"]>) => {
      setFailed(false);
      login(...how).catch(() => setFailed(true));
    },
    [login],
  );
  return { signIn, failed };
}
