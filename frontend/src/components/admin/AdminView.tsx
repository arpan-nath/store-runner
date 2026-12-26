"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { CatalogPanel } from "@/components/admin/CatalogPanel";
import { StaffPanel } from "@/components/admin/StaffPanel";
import { useApp } from "@/components/AppProviders";
import { useStaff } from "@/components/AuthProvider";
import { RequireAuth } from "@/components/RequireAuth";
import type { MessageKey } from "@/lib/i18n";

type Tab = "staff" | "catalog";

const TABS: { id: Tab; label: MessageKey }[] = [
  { id: "staff", label: "tabStaff" },
  { id: "catalog", label: "tabCatalog" },
];

export function AdminView() {
  return (
    <RequireAuth path="/admin">
      <AdminScreen />
    </RequireAuth>
  );
}

function AdminScreen() {
  const { t } = useApp();
  const { storeCode, storeName } = useStaff();
  const [tab, setTab] = useState<Tab>("staff");
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  // Deux onglets : chaque flèche mène à l'autre.
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next: Tab = tab === "staff" ? "catalog" : "staff";
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 pb-28 sm:px-4">
      <div>
        <h1 className="text-2xl font-extrabold">{t("adminTitle")}</h1>
        <p className="text-neutral-600">
          {storeCode} · {storeName}
        </p>
      </div>
      <div
        role="tablist"
        aria-label={t("adminTitle")}
        onKeyDown={handleKeyDown}
        className="grid grid-cols-2 rounded-xl bg-neutral-200 p-1"
      >
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            ref={(element) => {
              tabRefs.current[id] = element;
            }}
            type="button"
            role="tab"
            id={`admin-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={tab === id ? `admin-panel-${id}` : undefined}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            className={`min-h-12 rounded-lg font-semibold ${
              tab === id ? "bg-white shadow-sm" : "text-neutral-600"
            }`}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div
        key={tab}
        role="tabpanel"
        id={`admin-panel-${tab}`}
        aria-labelledby={`admin-tab-${tab}`}
        className="flex flex-col gap-4"
      >
        {tab === "staff" ? <StaffPanel /> : <CatalogPanel />}
      </div>
    </main>
  );
}
