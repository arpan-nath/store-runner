"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState, type MouseEvent } from "react";
import { useApp } from "@/components/AppProviders";
import { useAuth } from "@/components/AuthProvider";
import { Loading } from "@/components/ui";
import { useSubmit } from "@/hooks/useSubmit";
import { isValidPin, MAX_PIN_LENGTH } from "@/lib/admin";
import { ApiClientError, getStores, type ClientErrorCode } from "@/lib/api";
import { errorLabel, roleLabel, type Locale } from "@/lib/i18n";
import { hasUnsentRequests } from "@/lib/outboxStore";
import type { StaffRole, StoreSummary } from "@/types/api";

const DEMO_STORES = "MTL-01 / LAV-01";
const DEMO_PINS: { role: StaffRole; pin: string }[] = [
  { role: "ASSOCIATE", pin: "1111" },
  { role: "RUNNER", pin: "2222" },
  { role: "MANAGER", pin: "9999" },
];

export function LoginView() {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "authenticated") router.replace("/");
  }, [router, status]);

  return status === "anonymous" ? <LoginScreen /> : <Loading />;
}

function loginErrorLabel(locale: Locale, code: ClientErrorCode): string {
  // Sur cet écran, un 401 sans corps lisible signifie aussi « PIN incorrect ».
  return errorLabel(locale, code === "UNAUTHORIZED" ? "INVALID_CREDENTIALS" : code);
}

/** Le focus reste où il est : Entrée au clavier valide au lieu de rejouer la touche cliquée. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

const keyStyle =
  "min-h-16 rounded-2xl border-2 border-neutral-300 bg-white text-2xl font-bold select-none hover:border-neutral-500 active:bg-neutral-200 disabled:opacity-60";

function LoginScreen() {
  const { profile, updateProfile, locale, t } = useApp();
  const { login, expired } = useAuth();
  const { busy, error, clearError, submit } = useSubmit();
  const storeSelectId = useId();
  const [stores, setStores] = useState<StoreSummary[] | null>(null);
  const [storesFailed, setStoresFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pin, setPin] = useState("");
  const [unsent, setUnsent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void hasUnsentRequests().then((found) => {
      if (!cancelled && found) setUnsent(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getStores()
      .then(({ items }) => {
        if (!cancelled) setStores(items);
      })
      .catch(() => {
        if (!cancelled) setStoresFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const onlyStore = stores?.length === 1 ? stores[0] : undefined;
  const store = stores?.find((item) => item.code === profile.storeCode) ?? onlyStore;
  const canSubmit = Boolean(store) && isValidPin(pin) && !busy;

  const editPin = useCallback(
    (edit: (current: string) => string) => {
      if (busy) return;
      clearError();
      setPin(edit);
    },
    [busy, clearError],
  );
  const addDigit = useCallback(
    (digit: string) => editPin((current) => (current + digit).slice(0, MAX_PIN_LENGTH)),
    [editPin],
  );
  const removeDigit = useCallback(() => editPin((current) => current.slice(0, -1)), [editPin]);

  const handleSubmit = useCallback(async () => {
    if (!store || !canSubmit) return;
    const loggedIn = await submit(async () => {
      try {
        await login({ storeCode: store.code, pin });
      } catch (cause) {
        // Sans réponse du serveur, le PIN reste saisi pour réessayer en un tap.
        if (!(cause instanceof ApiClientError && cause.code === "NETWORK_ERROR")) setPin("");
        throw cause;
      }
    });
    if (loggedIn) updateProfile({ storeCode: store.code });
  }, [canSubmit, login, pin, store, submit, updateProfile]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^\d$/.test(event.key)) {
        // Un bouton cliqué auparavant (langue…) capterait sinon l'Entrée finale.
        if (event.target instanceof HTMLButtonElement) event.target.blur();
        addDigit(event.key);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        removeDigit();
      } else if (event.key === "Enter") {
        // Un bouton atteint au clavier garde son propre comportement.
        if (event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        void handleSubmit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addDigit, handleSubmit, removeDigit]);

  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-4 px-3 py-5 pb-10">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">{t("loginTitle")}</h1>
        <p className="text-neutral-600">{t("loginIntro")}</p>
      </div>

      {expired && !error && (
        <p className="rounded-xl bg-amber-100 px-4 py-3 font-medium text-amber-950">
          {errorLabel(locale, "UNAUTHORIZED")}
        </p>
      )}
      {unsent && (
        <p className="rounded-xl bg-amber-100 px-4 py-3 font-medium text-amber-950">
          {t("unsentRequests")}
        </p>
      )}

      {storesFailed ? (
        <div role="alert" className="rounded-xl bg-red-700 px-4 py-2 font-semibold text-white">
          <p>{t("storesFailed")}</p>
          <button
            type="button"
            onClick={() => {
              setStoresFailed(false);
              setAttempt((n) => n + 1);
            }}
            className="min-h-12 underline underline-offset-4"
          >
            {t("retry")}
          </button>
        </div>
      ) : (
        <div>
          <label htmlFor={storeSelectId} className="mb-1 block font-semibold">
            {t("store")}
          </label>
          <select
            id={storeSelectId}
            value={store?.code ?? ""}
            disabled={!stores || busy}
            onChange={(event) => {
              clearError();
              updateProfile({ storeCode: event.target.value });
            }}
            className="min-h-13 w-full rounded-xl border-2 border-neutral-300 bg-white px-4 text-base font-semibold disabled:opacity-60"
          >
            <option value="" disabled>
              {t(!stores ? "loading" : stores.length === 0 ? "noStores" : "chooseStore")}
            </option>
            {stores?.map(({ id, code, name }) => (
              <option key={id} value={code}>
                {code} · {name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div role="group" aria-label={t("pin")} className="flex flex-col gap-3">
        <div data-testid="pin-display" data-length={pin.length} className="py-2">
          <p aria-live="polite" className="sr-only">
            {t("pinEntered", { n: pin.length })}
          </p>
          <div aria-hidden className="flex justify-center gap-3">
            {Array.from({ length: MAX_PIN_LENGTH }, (_, i) => (
              <span
                key={i}
                className={`size-4 rounded-full border-2 ${
                  i < pin.length ? "border-neutral-900 bg-neutral-900" : "border-neutral-400"
                }`}
              />
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-red-700 px-4 py-3 font-semibold text-white">
            {error === "NETWORK_ERROR" ? t("networkRetry") : loginErrorLabel(locale, error)}
          </p>
        )}

        <div className="grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={busy}
              onMouseDown={keepFocus}
              onClick={() => addDigit(digit)}
              className={keyStyle}
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            onMouseDown={keepFocus}
            onClick={() => editPin(() => "")}
            className={`${keyStyle} text-base`}
          >
            {t("pinClear")}
          </button>
          <button
            type="button"
            disabled={busy}
            onMouseDown={keepFocus}
            onClick={() => addDigit("0")}
            className={keyStyle}
          >
            0
          </button>
          <button
            type="button"
            disabled={busy}
            onMouseDown={keepFocus}
            onClick={removeDigit}
            aria-label={t("pinBackspace")}
            className={keyStyle}
          >
            <span aria-hidden>⌫</span>
          </button>
        </div>
        <button
          type="button"
          disabled={!canSubmit}
          aria-busy={busy}
          onMouseDown={keepFocus}
          onClick={() => void handleSubmit()}
          className="min-h-16 rounded-2xl bg-blue-700 text-xl font-extrabold text-white hover:bg-blue-800 disabled:bg-neutral-300 disabled:text-neutral-600"
        >
          {t(busy ? "loggingIn" : "pinSubmit")}
        </button>
      </div>

      <DemoCodes onPick={(value) => editPin(() => value)} />
    </main>
  );
}

function DemoCodes({ onPick }: { onPick: (pin: string) => void }) {
  const { locale, t } = useApp();
  const panelId = useId();
  const [open, setOpen] = useState(false);

  return (
    <section className="text-sm text-neutral-600">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onMouseDown={keepFocus}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-12 items-center gap-2 font-medium"
      >
        <span aria-hidden>{open ? "▾" : "▸"}</span>
        {t("demoCodes")}
      </button>
      <div id={panelId} hidden={!open} className="rounded-xl border border-neutral-200 bg-white p-3">
        <p className="mb-2 font-semibold">{DEMO_STORES}</p>
        <ul className="flex flex-wrap gap-2">
          {DEMO_PINS.map(({ role, pin }) => (
            <li key={role}>
              <button
                type="button"
                onMouseDown={keepFocus}
                onClick={() => onPick(pin)}
                className="min-h-12 rounded-xl border-2 border-neutral-300 px-3 font-semibold text-neutral-900 hover:border-neutral-500"
              >
                {roleLabel(locale, role)} <span className="tabular-nums">{pin}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
