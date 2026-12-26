"use client";

import { useState } from "react";
import { useApp, useRealtime } from "@/components/AppProviders";
import { Elapsed, StatusBadge } from "@/components/ui";
import {
  formatTicketNumber,
  handoverTarget,
  resolveTicketVariant,
  type LiveTicket,
} from "@/lib/domain";
import { zoneLabel } from "@/lib/i18n";

export function ActiveRequests({
  tickets,
  associateName,
}: {
  tickets: LiveTicket[];
  associateName: string;
}) {
  const { locale, t } = useApp();
  const { products } = useRealtime();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const visible =
    scope === "mine" ? tickets.filter((x) => x.associateName === associateName) : tickets;

  return (
    <section aria-label={t("activeRequests")}>
      <div className="mb-2 grid grid-cols-2 rounded-xl bg-neutral-200 p-1">
        {(["mine", "all"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={scope === value}
            onClick={() => setScope(value)}
            className={`min-h-12 rounded-lg font-semibold ${
              scope === value ? "bg-white shadow-sm" : "text-neutral-600"
            }`}
          >
            {t(value === "mine" ? "mine" : "wholeStore")}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="py-3 text-neutral-600">{t("noActiveRequests")}</p>
      ) : (
        <ul className="-mx-3 flex snap-x gap-2 overflow-x-auto px-3 pb-2">
          {visible.map((ticket) => {
            const item = resolveTicketVariant(
              ticket,
              handoverTarget(ticket) === "alternative" ? "alternative" : "requested",
              products,
            );
            return (
              <li
                key={ticket.id}
                className="w-60 shrink-0 snap-start rounded-xl border border-neutral-200 bg-white p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-extrabold tabular-nums">
                    {formatTicketNumber(ticket.ticketNumber)}
                  </span>
                  <Elapsed createdAt={ticket.createdAt} />
                </div>
                {item && (
                  <>
                    <p className="mt-1 truncate font-semibold">{item.product.name}</p>
                    <p className="truncate text-sm text-neutral-700">
                      {t("size")} {item.size}, {item.color}
                    </p>
                  </>
                )}
                {scope === "all" && (
                  <p className="truncate text-sm text-neutral-600">
                    {ticket.associateName}, {zoneLabel(locale, ticket.zoneLabel)}
                  </p>
                )}
                <div className="mt-2">
                  <StatusBadge status={ticket.status} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
