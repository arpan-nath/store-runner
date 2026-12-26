"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getMe, isUnauthorized, pinLogin } from "@/lib/api";
import {
  clearSession,
  expireSession,
  isStaffProfile,
  loadSession,
  saveSession,
  subscribeSession,
  updateSessionStaff,
  wasSessionExpired,
} from "@/lib/session";
import type { PinLoginRequest, StaffProfile } from "@/types/api";

/** `loading` : session pas encore lue (hydratation) ou en cours de revalidation. */
export type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: AuthStatus;
  /** Renseignés uniquement quand `status` vaut `authenticated`. */
  staff: StaffProfile | null;
  token: string | null;
  /** La dernière session a été refusée par le serveur. */
  expired: boolean;
  login: (credentials: PinLoginRequest) => Promise<void>;
  logout: () => void;
  /** Relit le profil, par exemple après que le manager a modifié sa propre fiche. */
  refreshStaff: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}

/** Employé connecté. À n'utiliser que sous `RequireAuth`. */
export function useStaff(): StaffProfile {
  const { staff } = useAuth();
  if (!staff) throw new Error("useStaff must be used within RequireAuth");
  return staff;
}

/** `undefined` : rendu serveur ou hydratation, la session n'est pas encore lisible. */
const serverSession = () => undefined;

async function revalidate(): Promise<void> {
  const token = loadSession()?.token;
  if (!token) return;
  try {
    const staff = await getMe();
    if (isStaffProfile(staff)) updateSessionStaff(token, staff);
  } catch (error) {
    // Hors ligne ou serveur en panne : la session stockée reste valable.
    if (isUnauthorized(error)) expireSession(token);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const session = useSyncExternalStore(subscribeSession, loadSession, serverSession);
  const expired = useSyncExternalStore(subscribeSession, wasSessionExpired, () => false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void revalidate().finally(() => {
      if (!cancelled) setChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (credentials: PinLoginRequest) => {
    saveSession(await pinLogin(credentials));
  }, []);

  const logout = useCallback(() => {
    clearSession();
    router.replace("/login");
  }, [router]);

  const value = useMemo<AuthContextValue>(() => {
    const shared = { expired, login, logout, refreshStaff: revalidate };
    if (session === undefined || (session && checking)) {
      return { ...shared, status: "loading", staff: null, token: null };
    }
    if (!session) return { ...shared, status: "anonymous", staff: null, token: null };
    return { ...shared, status: "authenticated", staff: session.staff, token: session.token };
  }, [checking, expired, login, logout, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
