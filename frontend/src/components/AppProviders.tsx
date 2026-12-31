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
import { AuthProvider, useAuth } from "@/components/AuthProvider";
import { useStoreRealtime, type StoreRealtime } from "@/hooks/useStoreRealtime";
import { useTicketOutbox, type TicketOutbox } from "@/hooks/useTicketOutbox";
import { ApiClientError, isUnauthorized } from "@/lib/api";
import { formatTicketNumber } from "@/lib/domain";
import {
  errorLabel,
  statusLabel,
  translate,
  type Locale,
  type MessageKey,
  type MessageVars,
} from "@/lib/i18n";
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
  locale: Locale;
  t: (key: MessageKey, vars?: MessageVars) => string;
  updateProfile: (patch: Partial<UserProfile>) => void;
  toast: (tone: ToastTone, text: string) => void;
  toastError: (error: unknown) => void;
}

const AppContext = createContext<AppContextValue | null>(null);
const RealtimeContext = createContext<StoreRealtime | null>(null);
const OutboxContext = createContext<TicketOutbox | null>(null);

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

export function useOutbox(): TicketOutbox {
  const value = useContext(OutboxContext);
  if (!value) throw new Error("useOutbox must be used within AppProviders");
  return value;
}

const TOAST_MS: Record<ToastTone, number> = { success: 3500, info: 5000, error: 7000 };
const MAX_TOASTS = 3;

const TOAST_STYLE: Record<ToastTone, string> = {
  success: "bg-emerald-700",
  error: "bg-red-700",
  info: "bg-blue-700",
};

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <AppShell>{children}</AppShell>
    </AuthProvider>
  );
}

function AppShell({ children }: { children: ReactNode }) {
  const { staff, token } = useAuth();
  const profile = useSyncExternalStore(subscribeProfile, loadProfile, () => DEFAULT_PROFILE);
  const realtime = useStoreRealtime(staff && token ? { storeId: staff.storeId, token } : null);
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
      locale,
      t: (key, vars) => translate(locale, key, vars),
      updateProfile: saveProfile,
      toast,
      toastError: (error) => {
        // Session fermée : `/login` l'explique déjà.
        if (isUnauthorized(error)) return;
        toast(
          "error",
          errorLabel(locale, error instanceof ApiClientError ? error.code : "INTERNAL_ERROR"),
        );
      },
    }),
    [locale, profile, toast],
  );

  const outbox = useTicketOutbox(
    staff,
    token,
    realtime,
    useMemo(
      () => ({
        sent: ({ ticketNumber, status }, { item }) => {
          const number = formatTicketNumber(ticketNumber);
          if (status === "PENDING") {
            app.toast("success", app.t("ticketSent", { number }));
            return;
          }
          // Renvoi d'une demande déjà reçue : le runner l'a prise ou close entre-temps.
          app.toast(
            status === "OUT_OF_STOCK" ? "error" : "info",
            app.t("ticketState", {
              number,
              item: app.t("itemLabel", item),
              status: statusLabel(locale, status),
            }),
          );
        },
        failed: ({ item, code }) =>
          app.toast(
            "error",
            app.t("itemNotice", {
              item: app.t("itemLabel", item),
              reason: errorLabel(locale, code),
            }),
          ),
        cancelled: ({ item }, ticket) =>
          app.toast(
            "info",
            ticket
              ? app.t("ticketCancelled", { number: formatTicketNumber(ticket.ticketNumber) })
              : app.t("queuedCancelled", { item: app.t("itemLabel", item) }),
          ),
        taken: ({ item }, status) =>
          app.toast(
            "error",
            app.t("itemNotice", {
              item: app.t("itemLabel", item),
              reason: status
                ? app.t("cancelClaimedStatus", { status: statusLabel(locale, status) })
                : app.t("cancelClaimed"),
            }),
          ),
        unconfirmed: ({ item }) =>
          app.toast(
            "error",
            app.t("itemNotice", {
              item: app.t("itemLabel", item),
              reason: app.t("cancelUnconfirmed"),
            }),
          ),
      }),
      [app, locale],
    ),
  );

  return (
    <AppContext.Provider value={app}>
      <RealtimeContext.Provider value={realtime}>
        <OutboxContext.Provider value={outbox}>{children}</OutboxContext.Provider>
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
