import {
  clearReportMemory,
  setReportEpoch,
} from "../features/reporting/reportMemory";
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
  beginLogout: () => void;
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
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deadline = useRef<{ epoch: string; at: number } | null>(null);

  const beginLogout = useCallback(() => {
    clearReportMemory();
    active.current = false;
    if (expiryTimer.current) clearTimeout(expiryTimer.current);
    ++generation.current;
    setMasked(true);
    channel.current?.postMessage("logout-started");
  }, []);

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
            const started = Date.now();
            const next = await getSession();
            if (!active.current || current !== generation.current) continue;
            if (expiryTimer.current) clearTimeout(expiryTimer.current);
            if (next.authenticated) {
              const candidate = started + next.expiresInSeconds * 1000;
              const at =
                deadline.current?.epoch === next.sessionEpoch
                  ? Math.min(deadline.current.at, candidate)
                  : candidate;
              deadline.current = { epoch: next.sessionEpoch, at };
              if (at <= Date.now()) {
                clearReportMemory();
                setSession({ authenticated: false, antiforgeryToken: "" });
                continue;
              }
              expiryTimer.current = setTimeout(() => {
                ++generation.current;
                clearReportMemory();
                setSession(null);
                setMasked(true);
                channel.current?.postMessage("session-changed");
                void refresh();
              }, at - Date.now());
            } else {
              deadline.current = null;
            }
            const identity = next.authenticated
              ? next.sessionEpoch
              : "anonymous";
            if (observedIdentity.current !== identity) {
              observedIdentity.current = identity;
              // Notification only: never identity, credential or workflow data.
              channel.current?.postMessage("session-changed");
            }
            setReportEpoch(next.authenticated ? next.sessionEpoch : null);
            setSession(next);
          } catch (error) {
            if (!active.current || current !== generation.current) continue;
            clearReportMemory();
            setSession({ authenticated: false, antiforgeryToken: "" });
            if (!(error instanceof ApiError))
              console.error("session-refresh-failed");
          }
        } while (active.current && current !== generation.current);
      } finally {
        inFlight.current = null;
        if (
          active.current &&
          current === generation.current &&
          document.visibilityState !== "hidden"
        )
          setMasked(false);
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
      active.current = true;
      void refresh();
    };
    const hide = () => {
      active.current = false;
      ++generation.current;
      setMasked(true);
    };
    const visible = () => {
      if (document.visibilityState === "visible") revalidate();
      else hide();
    };
    const notifications =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel("aliss-session");
    channel.current = notifications;
    if (notifications)
      notifications.onmessage = (event) => {
        if (event.data === "session-changed") revalidate();
        else if (event.data === "logout-started") {
          active.current = false;
          if (expiryTimer.current) clearTimeout(expiryTimer.current);
          ++generation.current;
          clearReportMemory();
          setSession(null);
          setMasked(true);
        }
      };
    const expired = () => {
      clearReportMemory();
      setSession(null);
      void refresh();
    };
    window.addEventListener(sessionInvalidatedEvent, expired);
    window.addEventListener("pageshow", revalidate);
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visible);
    return () => {
      invalidatePending();
      if (expiryTimer.current) clearTimeout(expiryTimer.current);
      notifications?.close();
      channel.current = null;
      window.removeEventListener(sessionInvalidatedEvent, expired);
      window.removeEventListener("pageshow", revalidate);
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, invalidatePending]);

  return (
    <AuthContext.Provider value={{ session, masked, refresh, beginLogout }}>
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
