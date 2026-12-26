"use client";

import { useApp } from "@/components/AppProviders";
import { useStaff } from "@/components/AuthProvider";
import { RequireAuth } from "@/components/RequireAuth";
import { Loading } from "@/components/ui";
import { useDailyStats } from "@/hooks/useDailyStats";
import { formatDay, formatOutOfStockRate, formatResponseDuration } from "@/lib/domain";
import type { MessageKey } from "@/lib/i18n";
import type { DailyStatsResponse } from "@/types/api";

export function StatsView() {
  return (
    <RequireAuth path="/stats">
      <StatsScreen />
    </RequireAuth>
  );
}

function StatsScreen() {
  const { locale, t } = useApp();
  const { stats, refreshing, failed, refresh } = useDailyStats(useStaff().storeId);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 pb-28 sm:px-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{t("dayStats")}</h1>
          {stats && <p className="text-neutral-600">{formatDay(stats.date, locale)}</p>}
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          className="min-h-12 rounded-xl border-2 border-neutral-800 bg-white px-4 font-bold disabled:opacity-60"
        >
          {t("refresh")}
        </button>
      </div>

      {failed && (
        <p role="alert" className="rounded-xl bg-red-700 px-4 py-3 font-semibold text-white">
          {t("statsFailed")}
        </p>
      )}
      {stats ? <Stats stats={stats} /> : !failed && <Loading />}
    </main>
  );
}

function Stats({ stats }: { stats: DailyStatsResponse }) {
  const { t } = useApp();
  const { totalTickets, topOutOfStockVariants } = stats;

  const kpis: [MessageKey, string | number][] = [
    ["totalTickets", totalTickets],
    ["activeNow", stats.activeTickets],
    ["avgResponse", formatResponseDuration(stats.avgResponseSeconds)],
    ["outOfStockRate", formatOutOfStockRate(stats.outOfStockRate, totalTickets)],
  ];
  const breakdown: [MessageKey, number][] = [
    ["statFound", stats.foundCount],
    ["statCompleted", stats.completedCount],
    ["statOutOfStock", stats.outOfStockCount],
    ["statAltProposed", stats.alternativeProposedCount],
    ["statAltAccepted", stats.alternativeAcceptedCount],
    ["statCancelled", stats.cancelledCount],
  ];

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-neutral-200 bg-white p-4">
            <dt className="text-sm font-medium text-neutral-600">{t(label)}</dt>
            <dd className="mt-1 text-3xl font-extrabold">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-4 md:grid-cols-2">
        <section aria-labelledby="breakdown-title">
          <h2 id="breakdown-title" className="mb-2 font-bold">
            {t("breakdown")}
          </h2>
          <dl className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white px-4">
            {breakdown.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3 py-3">
                <dt>{t(label)}</dt>
                <dd className="text-lg font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="top-title">
          <h2 id="top-title" className="mb-2 font-bold">
            {t("topOutOfStock")}
          </h2>
          {totalTickets === 0 || topOutOfStockVariants.length === 0 ? (
            <p className="rounded-2xl border border-neutral-200 bg-white px-4 py-10 text-center text-neutral-600">
              {t(totalTickets === 0 ? "noTicketsToday" : "noOutOfStockToday")}
            </p>
          ) : (
            <ol className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white px-4">
              {topOutOfStockVariants.map((variant) => (
                <li key={variant.variantId} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{variant.productName}</p>
                    <p className="text-sm">
                      {t("size")} {variant.size}, {variant.color}
                    </p>
                    <p className="text-sm break-all text-neutral-600">{variant.variantSku}</p>
                  </div>
                  <span className="text-2xl font-extrabold tabular-nums">{variant.count}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}
