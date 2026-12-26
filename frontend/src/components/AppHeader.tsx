"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp, useRealtime } from "@/components/AppProviders";
import { connectionLabel, type MessageKey } from "@/lib/i18n";
import type { ConnectionStatus } from "@/lib/ws";

const ROUTES: { href: string; label: MessageKey }[] = [
  { href: "/", label: "navHome" },
  { href: "/floor", label: "navFloor" },
  { href: "/runner", label: "navRunner" },
  { href: "/stock", label: "navStock" },
  { href: "/stats", label: "navStats" },
];

const DOT: Record<ConnectionStatus, string> = {
  connected: "bg-emerald-400",
  connecting: "bg-amber-400 motion-safe:animate-pulse",
  reconnecting: "bg-amber-400 motion-safe:animate-pulse",
  disconnected: "bg-red-500",
};

export function AppHeader() {
  const pathname = usePathname();
  const { locale, t, updateProfile } = useApp();
  const { connection, resync, syncing, syncFailed } = useRealtime();

  return (
    <header className="sticky top-0 z-30 bg-neutral-950 pt-[env(safe-area-inset-top)] text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 px-3 sm:px-4">
        <Link href="/" className="flex min-h-12 items-center text-lg font-extrabold tracking-tight">
          Store Runner
        </Link>

        <div className="ml-auto flex items-center gap-1 md:order-3">
          <span
            data-testid="connection-status"
            data-status={connection}
            className="flex items-center gap-2 text-sm font-medium"
          >
            <span aria-hidden className={`size-2.5 rounded-full ${DOT[connection]}`} />
            {connectionLabel(locale, connection)}
          </span>
          <button
            type="button"
            onClick={() => void resync()}
            disabled={syncing}
            aria-label={t("resync")}
            title={t("resync")}
            className="grid size-12 place-items-center rounded-lg hover:bg-white/10 disabled:opacity-60"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className={`size-5 ${syncing ? "motion-safe:animate-spin" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => updateProfile({ locale: locale === "fr" ? "en" : "fr" })}
            aria-label={t("switchLocale")}
            className="flex min-h-12 items-center gap-1 rounded-lg px-2 text-sm font-bold hover:bg-white/10"
          >
            <span className={locale === "fr" ? "" : "text-neutral-500"}>FR</span>
            <span className={locale === "en" ? "" : "text-neutral-500"}>EN</span>
          </button>
        </div>

        <nav
          aria-label={t("navLabel")}
          className="grid w-full grid-cols-5 md:order-2 md:flex md:w-auto"
        >
          {ROUTES.map(({ href, label }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-12 items-center justify-center border-b-4 px-1 text-sm md:px-3 font-semibold ${
                  active
                    ? "border-blue-500 text-white"
                    : "border-transparent text-neutral-400 hover:text-white"
                }`}
              >
                {t(label)}
              </Link>
            );
          })}
        </nav>
      </div>

      {syncFailed && !syncing && (
        <div role="alert" className="bg-red-700 text-sm font-semibold">
          <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 sm:px-4">
            <p className="flex-1 py-2">{t("syncFailed")}</p>
            <button
              type="button"
              onClick={() => void resync()}
              className="min-h-12 px-2 underline underline-offset-4"
            >
              {t("retry")}
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
