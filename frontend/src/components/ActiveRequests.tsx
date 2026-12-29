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
import { errorLabel, zoneLabel } from "@/lib/i18n";
import type { QueuedRequest } from "@/lib/outbox";
import type { OutboxFailure } from "@/lib/outboxStore";

export function ActiveRequests({
  tickets,
  queued,
  failed,
  onDismissFailure,
  associateName,
  isCancelling,
  onCancel,
}: {
  tickets: LiveTicket[];
  /** Demandes de l'associé pas encore reçues par le serveur. */
  queued: QueuedRequest[];
  /** Demandes refusées, affichées jusqu'à ce que l'associé les masque. */
  failed: OutboxFailure[];
  onDismissFailure: (id: string) => void;
  associateName: string;
  isCancelling: (ticketId: number) => boolean;
  onCancel: (ticket: LiveTicket) => void;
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
      {failed.length > 0 && (
        <ul className="mb-2 flex flex-col gap-2">
          {failed.map(({ id, item, body, code }) => (
            <li key={id} className="rounded-xl border-2 border-red-700 bg-red-50 p-3">
              <span className="inline-block rounded-md bg-red-700 px-2 py-1 text-xs font-bold text-white">
                {t("sendFailed")}
              </span>
              <p className="mt-1 font-semibold">{item.productName}</p>
              <p className="text-sm text-neutral-700">
                {t("size")} {item.size}, {item.color}, {zoneLabel(locale, body.zoneLabel)}
              </p>
              <p className="mt-1 font-medium text-red-800">{errorLabel(locale, code)}</p>
              <button
                type="button"
                onClick={() => onDismissFailure(id)}
                aria-label={t("dismissFailureLabel", {
                  product: item.productName,
                  size: item.size,
                  color: item.color,
                })}
                className="mt-2 min-h-12 w-full rounded-lg border-2 border-red-700 bg-white font-semibold text-red-700"
              >
                {t("dismissFailure")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {visible.length === 0 && queued.length === 0 ? (
        <p className="py-3 text-neutral-600">{t("noActiveRequests")}</p>
      ) : (
        <ul className="-mx-3 flex snap-x gap-2 overflow-x-auto px-3 pb-2">
          {queued.map(({ id, item, body, createdAt, phase, memoryOnly }) => (
            <li
              key={id}
              className={`w-60 shrink-0 snap-start rounded-xl border bg-white p-3 ${
                phase === "waiting" ? "border-amber-400" : "border-neutral-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-block rounded-md px-2 py-1 text-xs font-bold whitespace-nowrap ${
                    phase === "waiting"
                      ? "bg-amber-400 text-neutral-950"
                      : "bg-neutral-200 text-neutral-900"
                  }`}
                >
                  {t(phase === "waiting" ? "waitingNetwork" : "sending")}
                </span>
                <Elapsed createdAt={createdAt} />
              </div>
              <p className="mt-1 truncate font-semibold">{item.productName}</p>
              <p className="truncate text-sm text-neutral-700">
                {t("size")} {item.size}, {item.color}
              </p>
              <p className="truncate text-sm text-neutral-600">
                {zoneLabel(locale, body.zoneLabel)}
              </p>
              {memoryOnly && phase === "waiting" && (
                <p className="mt-1 text-sm font-semibold text-amber-900">{t("keepAppOpen")}</p>
              )}
            </li>
          ))}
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
                {ticket.status === "PENDING" && ticket.associateName === associateName && (
                  <button
                    type="button"
                    disabled={isCancelling(ticket.id)}
                    onClick={() => onCancel(ticket)}
                    aria-label={t("cancelRequestLabel", {
                      number: formatTicketNumber(ticket.ticketNumber),
                    })}
                    className="mt-2 min-h-12 w-full rounded-lg border-2 border-neutral-300 font-semibold text-red-700 hover:border-red-700 disabled:opacity-60"
                  >
                    {t(isCancelling(ticket.id) ? "cancelling" : "cancelRequest")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
