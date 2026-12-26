"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp, useRealtime } from "@/components/AppProviders";
import { useAuth } from "@/components/AuthProvider";
import { routesFor } from "@/lib/access";
import { connectionLabel, roleLabel } from "@/lib/i18n";
import type { ConnectionStatus } from "@/lib/ws";

const DOT: Record<ConnectionStatus, string> = {
  connected: "bg-emerald-400",
  connecting: "bg-amber-400 motion-safe:animate-pulse",
  reconnecting: "bg-amber-400 motion-safe:animate-pulse",
  disconnected: "bg-red-500",
};

export function AppHeader() {
  const pathname = usePathname();
  const { locale, t, updateProfile } = useApp();
  const { staff, logout } = useAuth();
  const { connection, resync, syncing, syncFailed } = useRealtime();

  // Connecté, la ligne d'identité (3rem) défile avec la page ; le reste demeure collé en haut.
  return (
    <header
      className={`sticky z-30 bg-neutral-950 pt-[env(safe-area-inset-top)] text-white ${
        staff ? "-top-12" : "top-0"
      }`}
    >
      {staff && (
        <div className="bg-neutral-800">
          <div className="mx-auto flex h-12 max-w-7xl items-center gap-3 px-3 sm:px-4">
            <span
              title={staff.storeName}
              className="shrink-0 rounded-md bg-white px-2 py-1 text-xs font-extrabold text-neutral-950"
            >
              {staff.storeCode}
            </span>
            <p className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
              <span className="truncate text-sm font-bold">{staff.name}</span>
              <span className="self-start rounded bg-blue-700 px-1.5 text-xs font-bold sm:self-auto">
                {roleLabel(locale, staff.role)}
              </span>
            </p>
            <button
              type="button"
              onClick={logout}
              className="h-12 max-w-36 shrink-0 px-2 text-right text-xs leading-tight font-bold underline underline-offset-2 hover:bg-white/10 sm:max-w-none sm:text-sm"
            >
              {t("switchStaff")}
            </button>
          </div>
        </div>
      )}
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 px-3 sm:px-4">
        {staff ? (
          <Link
            href="/"
            className="flex min-h-12 items-center text-lg font-extrabold tracking-tight"
          >
            Store Runner
          </Link>
        ) : (
          <span className="flex min-h-12 items-center text-lg font-extrabold tracking-tight">
            Store Runner
          </span>
        )}

        <div className="ml-auto flex items-center gap-1 lg:order-3">
          {staff && (
            <>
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
            </>
          )}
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

        {staff && (
          <nav
            aria-label={t("navLabel")}
            className="flex w-full overflow-x-auto [scrollbar-width:none] lg:order-2 lg:w-auto"
          >
            {routesFor(staff.role).map(({ href, label }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-12 flex-auto items-center justify-center border-b-4 px-1 text-sm font-semibold lg:px-3 ${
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
        )}
      </div>

      {staff && syncFailed && !syncing && (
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
