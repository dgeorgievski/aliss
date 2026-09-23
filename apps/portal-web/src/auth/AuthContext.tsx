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
  const observedIdentity = useRef<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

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
      const identity = next.authenticated ? next.sessionEpoch : "anonymous";
      if (observedIdentity.current !== identity) {
        observedIdentity.current = identity;
        // Notification only: no identity, credential, or workflow data crosses tabs.
        channel.current?.postMessage("session-changed");
      }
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
      else setMasked(true);
    };
    const notifications =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel("aliss-session");
    channel.current = notifications;
    if (notifications)
      notifications.onmessage = (event) => {
        if (event.data === "session-changed") void refresh();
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
      notifications?.close();
      channel.current = null;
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
