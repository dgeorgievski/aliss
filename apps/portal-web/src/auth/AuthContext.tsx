import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import {
  ApiError,
  getSession,
  sessionInvalidatedEvent,
  type Session,
} from "../api/client";

type AuthState = {
  session: Session | null;
  masked: boolean;
  refresh: () => Promise<void>;
};
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [masked, setMasked] = useState(true);

  const generation = useRef(0);

  const invalidatePending = useCallback(() => {
    ++generation.current;
  }, []);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setMasked(true);
    const controller = new AbortController();
    try {
      const next = await getSession(controller.signal);
      if (current !== generation.current) return;
      setSession(next);
    } catch (error) {
      if (current !== generation.current) return;
      setSession({ authenticated: false, antiforgeryToken: "" });
      if (!(error instanceof ApiError)) console.error("session-refresh-failed");
    } finally {
      if (current === generation.current) setMasked(false);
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
    const expired = () => {
      setSession(null);
      void refresh();
    };
    window.addEventListener(sessionInvalidatedEvent, expired);
    window.addEventListener("pageshow", revalidate);
    document.addEventListener("visibilitychange", visible);
    return () => {
      invalidatePending();
      window.removeEventListener(sessionInvalidatedEvent, expired);
      window.removeEventListener("pageshow", revalidate);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, invalidatePending]);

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
