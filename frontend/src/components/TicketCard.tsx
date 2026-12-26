"use client";

import { useApp, useRealtime } from "@/components/AppProviders";
import { Elapsed, StatusBadge } from "@/components/ui";
import {
  canProposeAlternative,
  formatTicketNumber,
  handoverTarget,
  isVariantRequestable,
  resolveTicketVariant,
  type LiveTicket,
} from "@/lib/domain";
import { zoneLabel } from "@/lib/i18n";
import type { VariantWithProduct } from "@/types/api";

export type RunnerAction = "found" | "outOfStock" | "propose" | "complete";

interface TicketCardProps {
  ticket: LiveTicket;
  busy: boolean;
  highlighted: boolean;
  onAction: (ticket: LiveTicket, action: RunnerAction) => void;
}

export function TicketCard({ ticket, busy, highlighted, onAction }: TicketCardProps) {
  const { locale, t } = useApp();
  const { products } = useRealtime();
  const { status } = ticket;
  const number = formatTicketNumber(ticket.ticketNumber);
  const requested = resolveTicketVariant(ticket, "requested", products);
  const alternative = resolveTicketVariant(ticket, "alternative", products);
  const target = handoverTarget(ticket);
  const primary = target === "alternative" ? alternative : requested;
  const canAnswer = canProposeAlternative(status) || status === "ALTERNATIVE_ACCEPTED";

  return (
    <article
      aria-label={number}
      className={`flex flex-col rounded-2xl bg-white p-4 text-neutral-900 ${
        highlighted ? "kds-flash" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-3xl font-extrabold tabular-nums">{number}</h2>
        <Elapsed createdAt={ticket.createdAt} large />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusBadge status={status} />
        <p className="font-semibold">
          {zoneLabel(locale, ticket.zoneLabel)}, {ticket.associateName}
        </p>
      </div>

      <div className="mt-3 flex-1">
        {status === "ALTERNATIVE_ACCEPTED" && (
          <p className="mb-2 rounded-lg bg-teal-100 px-3 py-2 font-bold text-teal-900">
            {t("useAlternative")}
          </p>
        )}
        {target === "unknown" && (
          <p className="mb-2 rounded-lg bg-amber-100 px-3 py-2 font-bold text-amber-950">
            {t("verifyItem")}
          </p>
        )}
        {primary && <ItemDetails item={primary} />}

        {status === "PENDING" && requested && !isVariantRequestable(requested) && (
          <p className="mt-2 font-semibold text-red-700">{t("stockGone")}</p>
        )}
        {target === "alternative" && requested && (
          <p className="mt-2 text-neutral-600">
            {t("requested")} : <s>{`${requested.size}, ${requested.color}`}</s>
          </p>
        )}
        {(status === "ALTERNATIVE_PROPOSED" || target === "unknown") && alternative && (
          <div className="mt-3 rounded-xl border-2 border-violet-700 p-3">
            <p className="mb-1 font-bold text-violet-800">{t("alternative")}</p>
            <ItemDetails item={alternative} compact />
          </div>
        )}
        {status === "ALTERNATIVE_DECLINED" && alternative && (
          <p className="mt-2 font-semibold text-orange-800">
            {t("declinedNote", { item: `${alternative.size}, ${alternative.color}` })}
          </p>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-2">
        {canAnswer && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction(ticket, "found")}
              className="min-h-16 rounded-xl bg-emerald-700 text-lg font-extrabold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {t("haveItem")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction(ticket, "outOfStock")}
              className="min-h-14 rounded-xl bg-red-700 text-lg font-bold text-white hover:bg-red-800 disabled:opacity-60"
            >
              {t("noItem")}
            </button>
          </>
        )}
        {canProposeAlternative(status) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction(ticket, "propose")}
            className="min-h-14 rounded-xl border-2 border-violet-700 text-lg font-bold text-violet-800 hover:bg-violet-50 disabled:opacity-60"
          >
            {t("proposeAlt")}
          </button>
        )}
        {status === "ALTERNATIVE_PROPOSED" && (
          <p className="rounded-xl bg-violet-100 px-3 py-4 text-center font-semibold text-violet-900">
            {t("waitingAnswer")}
          </p>
        )}
        {status === "FOUND" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction(ticket, "complete")}
            className="min-h-18 rounded-xl bg-emerald-700 text-2xl font-extrabold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {t("delivered")}
          </button>
        )}
      </div>
    </article>
  );
}

function ItemDetails({ item, compact = false }: { item: VariantWithProduct; compact?: boolean }) {
  const { t } = useApp();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className={compact ? "text-lg font-extrabold" : "text-2xl leading-tight font-extrabold"}>
          {t("size")} {item.size}, {item.color}
        </p>
        {!compact && (
          <p className="mt-1">
            <span className="text-lg font-bold">{item.product.name}</span>{" "}
            <span className="text-neutral-600">{item.product.brand}</span>
          </p>
        )}
      </div>
      <p
        aria-label={`${t("location")} ${item.locationCode ?? t("noLocation")}`}
        className={`shrink-0 rounded-lg bg-neutral-950 px-3 py-1 font-extrabold whitespace-nowrap text-white ${
          !item.locationCode ? "text-sm" : compact ? "text-xl" : "text-3xl"
        }`}
      >
        {item.locationCode ?? t("noLocation")}
      </p>
    </div>
  );
}
