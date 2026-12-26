import type { StaffProfile, StaffRole } from "@/types/api";

export interface Session {
  token: string;
  expiresAt: string;
  staff: StaffProfile;
}

export const SESSION_KEY = "store-runner:session";

const ROLES: Record<StaffRole, true> = { ASSOCIATE: true, RUNNER: true, MANAGER: true };

export function isStaffProfile(value: unknown): value is StaffProfile {
  if (typeof value !== "object" || value === null) return false;
  const { id, storeId, storeCode, storeName, name, role } = value as Record<string, unknown>;
  return (
    typeof id === "number" &&
    typeof storeId === "number" &&
    typeof storeCode === "string" &&
    typeof storeName === "string" &&
    typeof name === "string" &&
    typeof role === "string" &&
    Object.hasOwn(ROLES, role)
  );
}

export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const { token, expiresAt, staff } = data as Record<string, unknown>;
    if (typeof token !== "string" || !token || !isStaffProfile(staff)) return null;
    return { token, expiresAt: typeof expiresAt === "string" ? expiresAt : "", staff };
  } catch {
    return null;
  }
}

/** Repli en mémoire si `localStorage` refuse l'écriture (navigation privée, quota). */
let memoryOnly = false;
let memoryRaw: string | null = null;
let cachedRaw: string | null = null;
let cachedSession: Session | null = null;
let expired = false;
const listeners = new Set<() => void>();

function readRaw(): string | null {
  if (memoryOnly) return memoryRaw;
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return memoryRaw;
  }
}

function writeRaw(raw: string | null): void {
  memoryRaw = raw;
  try {
    if (raw === null) window.localStorage.removeItem(SESSION_KEY);
    else window.localStorage.setItem(SESSION_KEY, raw);
    memoryOnly = false;
  } catch {
    memoryOnly = true;
  }
  listeners.forEach((listener) => listener());
}

/** Référence stable tant que la valeur stockée ne change pas (`useSyncExternalStore`). */
export function loadSession(): Session | null {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSession = parseSession(raw);
  }
  return cachedSession;
}

export function saveSession(session: Session): void {
  expired = false;
  writeRaw(JSON.stringify(session));
}

/** Actualise le profil, sauf si un autre employé s'est connecté entre-temps. */
export function updateSessionStaff(token: string, staff: StaffProfile): void {
  const session = loadSession();
  if (session?.token === token) writeRaw(JSON.stringify({ ...session, staff }));
}

export function clearSession(): void {
  expired = false;
  writeRaw(null);
}

/**
 * Ferme la session refusée par le serveur (401). Sans effet si le jeton refusé n'est plus
 * le jeton courant : une réponse tardive ne doit pas déconnecter l'employé suivant.
 */
export function expireSession(token: string): void {
  if (loadSession()?.token !== token) return;
  expired = true;
  writeRaw(null);
}

/** Vrai si la dernière session a été fermée par le serveur et non par l'employé. */
export function wasSessionExpired(): boolean {
  return expired;
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
