import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ApiError, getSession, type Session } from "../api/client";

type AuthState = {
  session: Session | null;
  masked: boolean;
  refresh: () => Promise<void>;
};
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [masked, setMasked] = useState(true);

  const refresh = useCallback(async () => {
    setMasked(true);
    const controller = new AbortController();
    try {
      const next = await getSession(controller.signal);
      setSession((previous) =>
        previous &&
        previous.authenticated &&
        next.authenticated &&
        previous.sessionEpoch !== next.sessionEpoch
          ? null
          : next,
      );
      setSession(next);
    } catch (error) {
      setSession({ authenticated: false, antiforgeryToken: "" });
      if (!(error instanceof ApiError)) console.error("session-refresh-failed");
    } finally {
      setMasked(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const revalidate = () => {
      void refresh();
    };
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("pageshow", revalidate);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("pageshow", revalidate);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ session, masked, refresh }}>
      <div key={session?.authenticated ? session.sessionEpoch : "anonymous"}>
        {children}
      </div>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("AuthProvider is required");
  return value;
}
