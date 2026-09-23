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
  const active = useRef(true);
  const inFlight = useRef<Promise<void> | null>(null);
  const observedIdentity = useRef<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const invalidatePending = useCallback(() => {
    active.current = false;
    ++generation.current;
  }, []);

  const refresh = useCallback(() => {
    ++generation.current;
    setMasked(true);
    if (inFlight.current) return inFlight.current;
    // Serialize the HTTP requests as well as React updates: parallel anonymous
    // bootstraps can set different antiforgery cookies in response order.
    const run = async () => {
      let current = generation.current;
      try {
        do {
          current = generation.current;
          try {
            const next = await getSession();
            if (!active.current || current !== generation.current) continue;
            const identity = next.authenticated
              ? next.sessionEpoch
              : "anonymous";
            if (observedIdentity.current !== identity) {
              observedIdentity.current = identity;
              // Notification only: never identity, credential or workflow data.
              channel.current?.postMessage("session-changed");
            }
            setSession(next);
          } catch (error) {
            if (!active.current || current !== generation.current) continue;
            setSession({ authenticated: false, antiforgeryToken: "" });
            if (!(error instanceof ApiError))
              console.error("session-refresh-failed");
          }
        } while (active.current && current !== generation.current);
      } finally {
        inFlight.current = null;
        if (active.current && current === generation.current) setMasked(false);
      }
    };
    inFlight.current = run();
    return inFlight.current;
  }, []);

  useEffect(() => {
    active.current = true;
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
