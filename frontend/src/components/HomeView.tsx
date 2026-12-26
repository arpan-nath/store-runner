"use client";

import Link from "next/link";
import { useApp } from "@/components/AppProviders";
import { useStaff } from "@/components/AuthProvider";
import { RequireAuth } from "@/components/RequireAuth";
import { routesFor, type ProtectedPath } from "@/lib/access";
import type { MessageKey } from "@/lib/i18n";

const CARDS: Record<
  Exclude<ProtectedPath, "/">,
  { title: MessageKey; hint: MessageKey; style: string; hintStyle: string }
> = {
  "/floor": {
    title: "roleAssociate",
    hint: "roleAssociateHint",
    style: "min-h-32 bg-blue-700 text-white hover:bg-blue-800",
    hintStyle: "text-white/85",
  },
  "/runner": {
    title: "roleRunner",
    hint: "roleRunnerHint",
    style: "min-h-32 bg-neutral-950 text-white hover:bg-neutral-800",
    hintStyle: "text-white/85",
  },
  "/stock": {
    title: "quickStock",
    hint: "quickStockHint",
    style: "border-2 border-neutral-300 bg-white hover:border-neutral-500",
    hintStyle: "text-neutral-600",
  },
  "/stats": {
    title: "dayStats",
    hint: "dayStatsHint",
    style: "border-2 border-neutral-300 bg-white hover:border-neutral-500",
    hintStyle: "text-neutral-600",
  },
  "/admin": {
    title: "adminTitle",
    hint: "adminHint",
    style: "border-2 border-neutral-300 bg-white hover:border-neutral-500",
    hintStyle: "text-neutral-600",
  },
};

export function HomeView() {
  return (
    <RequireAuth path="/">
      <HomeScreen />
    </RequireAuth>
  );
}

function HomeScreen() {
  const { t } = useApp();
  const { name, role, storeName } = useStaff();

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-3 py-6 pb-28 sm:px-4">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{t("homeGreeting", { name })}</h1>
        <p className="mt-1 text-neutral-600">{storeName}</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {routesFor(role).map(({ href }) => {
          if (href === "/") return null;
          const { title, hint, style, hintStyle } = CARDS[href];
          return (
            <li key={href}>
              <Link href={href} className={`block h-full rounded-2xl p-5 ${style}`}>
                <span className="block text-xl font-extrabold">{t(title)}</span>
                <span className={`mt-1 block ${hintStyle}`}>{t(hint)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
