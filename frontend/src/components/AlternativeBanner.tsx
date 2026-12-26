"use client";

import { useApp, useRealtime } from "@/components/AppProviders";
import { formatTicketNumber, isVariantRequestable, resolveTicketVariant } from "@/lib/domain";
import type { Ticket } from "@/types/api";

interface AlternativeBannerProps {
  ticket: Ticket;
  busy: boolean;
  onRespond: (ticket: Ticket, accepted: boolean) => void;
}

export function AlternativeBanner({ ticket, busy, onRespond }: AlternativeBannerProps) {
  const { t } = useApp();
  const { products } = useRealtime();
  const requested = resolveTicketVariant(ticket, "requested", products);
  const alternative = resolveTicketVariant(ticket, "alternative", products);
  const gone = alternative !== null && !isVariantRequestable(alternative);

  return (
    <section
      role="alert"
      aria-label={`${t("altTitle")} ${formatTicketNumber(ticket.ticketNumber)}`}
      className="rounded-2xl bg-violet-800 p-4 text-white shadow-xl"
    >
      <p className="font-bold">
        {formatTicketNumber(ticket.ticketNumber)} {t("altTitle")}
      </p>
      {alternative && (
        <>
          <p className="mt-1 font-medium">{alternative.product.name}</p>
          <p className="text-2xl font-extrabold">
            {t("size")} {alternative.size}, {alternative.color}
          </p>
          <p className="text-sm text-violet-100">
            {requested && (
              <>
                {t("altInsteadOf")} {requested.size}, {requested.color}.{" "}
              </>
            )}
            {t("location")} : {alternative.locationCode ?? t("noLocation")}
          </p>
        </>
      )}
      {gone && <p className="mt-2 font-semibold text-amber-200">{t("altGone")}</p>}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => onRespond(ticket, false)}
          className="min-h-16 rounded-xl border-2 border-white text-lg font-bold disabled:opacity-60"
        >
          {t("altDecline")}
        </button>
        <button
          type="button"
          disabled={busy || gone}
          onClick={() => onRespond(ticket, true)}
          className="min-h-16 rounded-xl bg-white text-lg font-extrabold text-violet-900 disabled:opacity-60"
        >
          {t("altAccept")}
        </button>
      </div>
    </section>
  );
}
