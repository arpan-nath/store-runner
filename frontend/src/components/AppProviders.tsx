"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useStoreRealtime, type StoreRealtime } from "@/hooks/useStoreRealtime";
import { ApiClientError } from "@/lib/api";
import { STORE_ID } from "@/lib/config";
import { errorLabel, translate, type Locale, type MessageKey, type MessageVars } from "@/lib/i18n";
import {
  DEFAULT_PROFILE,
  loadProfile,
  saveProfile,
  subscribeProfile,
  type UserProfile,
} from "@/lib/storage";

export type ToastTone = "success" | "error" | "info";

interface Toast {
  id: number;
  tone: ToastTone;
  text: string;
}

interface AppContextValue {
  profile: UserProfile;
  /** Faux pendant le rendu serveur et l'hydratation (profil pas encore lu). */
  ready: boolean;
  locale: Locale;
  t: (key: MessageKey, vars?: MessageVars) => string;
  updateProfile: (patch: Partial<UserProfile>) => void;
  toast: (tone: ToastTone, text: string) => void;
  toastError: (error: unknown) => void;
}

const AppContext = createContext<AppContextValue | null>(null);
const RealtimeContext = createContext<StoreRealtime | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used within AppProviders");
  return value;
}

export function useRealtime(): StoreRealtime {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error("useRealtime must be used within AppProviders");
  return value;
}

const TOAST_MS: Record<ToastTone, number> = { success: 3500, info: 5000, error: 7000 };
const MAX_TOASTS = 3;

const TOAST_STYLE: Record<ToastTone, string> = {
  success: "bg-emerald-700",
  error: "bg-red-700",
  info: "bg-blue-700",
};

const subscribeNever = () => () => undefined;

export function AppProviders({ children }: { children: ReactNode }) {
  const profile = useSyncExternalStore(subscribeProfile, loadProfile, () => DEFAULT_PROFILE);
  const ready = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const realtime = useStoreRealtime(STORE_ID);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextToastId = useRef(0);
  const { locale } = profile;

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (tone: ToastTone, text: string) => {
      const id = ++nextToastId.current;
      setToasts((list) => [...list, { id, tone, text }].slice(-MAX_TOASTS));
      window.setTimeout(() => dismiss(id), TOAST_MS[tone]);
    },
    [dismiss],
  );

  const app = useMemo<AppContextValue>(
    () => ({
      profile,
      ready,
      locale,
      t: (key, vars) => translate(locale, key, vars),
      updateProfile: saveProfile,
      toast,
      toastError: (error) =>
        toast(
          "error",
          errorLabel(locale, error instanceof ApiClientError ? error.code : "INTERNAL_ERROR"),
        ),
    }),
    [locale, profile, ready, toast],
  );

  return (
    <AppContext.Provider value={app}>
      <RealtimeContext.Provider value={realtime}>
        {children}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-50 mx-auto flex max-w-md flex-col gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          {toasts.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => dismiss(item.id)}
              className={`pointer-events-auto min-h-12 rounded-xl px-4 py-3 text-left font-semibold text-white shadow-lg ${TOAST_STYLE[item.tone]}`}
            >
              {item.text}
            </button>
          ))}
        </div>
      </RealtimeContext.Provider>
    </AppContext.Provider>
  );
}
