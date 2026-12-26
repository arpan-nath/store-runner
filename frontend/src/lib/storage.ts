import type { Locale } from "@/lib/i18n";

export type Role = "associate" | "runner";

export interface UserProfile {
  name: string;
  zone: string;
  role: Role | null;
  locale: Locale;
  soundEnabled: boolean;
}

/** Valeurs envoyées telles quelles à l'API ; seul l'affichage est traduit. */
export const FLOOR_ZONES = [
  "Femme",
  "Homme",
  "Chaussures",
  "Accessoires",
  "Caisse",
  "Cabines",
] as const;

export const PRESET_NAMES = ["Camille", "Alex", "Sam", "Lina", "Jordan"] as const;

/** `associateName`, `zoneLabel`, `runnerName` : VARCHAR(80). */
export const MAX_LABEL_LENGTH = 80;

export const DEFAULT_PROFILE: UserProfile = {
  name: "",
  zone: "",
  role: null,
  locale: "fr",
  soundEnabled: true,
};

const STORAGE_KEY = "store-runner:profile";

function toLabel(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_LABEL_LENGTH) : "";
}

export function parseProfile(raw: string | null): UserProfile {
  if (!raw) return DEFAULT_PROFILE;
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return DEFAULT_PROFILE;
    const { name, zone, role, locale, soundEnabled } = data as Record<string, unknown>;
    return {
      name: toLabel(name),
      zone: toLabel(zone),
      role: role === "associate" || role === "runner" ? role : null,
      locale: locale === "en" ? "en" : "fr",
      soundEnabled: soundEnabled !== false,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

/** Repli en mémoire si `localStorage` est bloqué (navigation privée, quota). */
let memoryRaw: string | null = null;
let cachedRaw: string | null = null;
let cachedProfile: UserProfile = DEFAULT_PROFILE;
const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return memoryRaw;
  }
}

/** Référence stable tant que la valeur stockée ne change pas (`useSyncExternalStore`). */
export function loadProfile(): UserProfile {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedProfile = parseProfile(raw);
  }
  return cachedProfile;
}

export function saveProfile(patch: Partial<UserProfile>): void {
  const raw = JSON.stringify({ ...loadProfile(), ...patch });
  memoryRaw = raw;
  try {
    window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Stockage indisponible : le profil reste valable pour la session.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
