"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActiveRequests } from "@/components/ActiveRequests";
import { AlternativeBanner } from "@/components/AlternativeBanner";
import { useApp, useRealtime } from "@/components/AppProviders";
import { CatalogFilters, useCatalogFilter } from "@/components/CatalogFilters";
import { IdentityGate } from "@/components/IdentityGate";
import { ProductCard, type RequestState } from "@/components/ProductCard";
import { Loading } from "@/components/ui";
import { useAction } from "@/hooks/useAction";
import { createTicket, respondToAlternative } from "@/lib/api";
import { STORE_ID } from "@/lib/config";
import { formatTicketNumber, isVariantRequestable, resolveTicketVariant } from "@/lib/domain";
import { zoneLabel } from "@/lib/i18n";
import type { Product, Ticket, Variant } from "@/types/api";

/** La variante reste verrouillée un instant après l'envoi : un double tap ne crée pas de doublon. */
const SENT_LOCK_MS = 1500;

export function FloorView() {
  return (
    <IdentityGate needsZone>
      <FloorScreen />
    </IdentityGate>
  );
}

function FloorScreen() {
  const { profile, locale, t, toast } = useApp();
  const { tickets, products, loading, applyTicket, onTicketEvent } = useRealtime();
  const requests = useAction();
  const responses = useAction();
  const filter = useCatalogFilter(products);
  const [requestStates, setRequestStates] = useState<Record<number, RequestState>>({});
  const { name, zone } = profile;
  /** Dernier statut vu, y compris après disparition du ticket de la file active. */
  const lastStatusById = useRef(new Map<number, Ticket["status"]>());
  const sentLockTimers = useRef(new Map<number, number>());

  useEffect(() => {
    for (const ticket of tickets) lastStatusById.current.set(ticket.id, ticket.status);
  }, [tickets]);

  useEffect(
    () => () => {
      for (const id of sentLockTimers.current.values()) window.clearTimeout(id);
      sentLockTimers.current.clear();
    },
    [],
  );

  useEffect(
    () =>
      onTicketEvent((kind, ticket) => {
        if (kind !== "updated" || ticket.associateName !== name) return;
        const number = formatTicketNumber(ticket.ticketNumber);
        if (ticket.status === "FOUND") toast("success", t("ticketFoundToast", { number }));
        if (ticket.status === "OUT_OF_STOCK") {
          const previous = lastStatusById.current.get(ticket.id);
          const which = previous === "ALTERNATIVE_ACCEPTED" ? "alternative" : "requested";
          const item = resolveTicketVariant(ticket, which, products);
          const label = item ? `${item.product.name}, ${item.size}, ${item.color}` : "?";
          toast("error", t("ticketOutToast", { number, item: label }));
        }
        lastStatusById.current.set(ticket.id, ticket.status);
      }),
    [name, onTicketEvent, products, t, toast],
  );

  const { run: runRequest } = requests;
  const handleRequest = useCallback(
    async (_product: Product, variant: Variant) => {
      if (!isVariantRequestable(variant)) return;
      const setState = (state: RequestState | null) =>
        setRequestStates((prev) => {
          const next = { ...prev };
          if (state) next[variant.id] = state;
          else delete next[variant.id];
          return next;
        });

      setState("sending");
      const sent = await runRequest(variant.id, async () => {
        const ticket = await createTicket({
          storeId: STORE_ID,
          requestedVariantId: variant.id,
          associateName: name,
          zoneLabel: zone,
        });
        applyTicket(ticket);
        toast("success", t("ticketSent", { number: formatTicketNumber(ticket.ticketNumber) }));
      });
      if (!sent) {
        setState(null);
        return;
      }
      setState("sent");
      const previousTimer = sentLockTimers.current.get(variant.id);
      if (previousTimer !== undefined) window.clearTimeout(previousTimer);
      const timer = window.setTimeout(() => {
        sentLockTimers.current.delete(variant.id);
        setState(null);
      }, SENT_LOCK_MS);
      sentLockTimers.current.set(variant.id, timer);
    },
    [applyTicket, name, runRequest, t, toast, zone],
  );

  const handleRespond = (ticket: Ticket, accepted: boolean) =>
    void responses.run(ticket.id, async () => {
      applyTicket(await respondToAlternative(ticket.id, accepted));
      toast(
        accepted ? "success" : "info",
        t(accepted ? "altAccepted" : "altDeclined", {
          number: formatTicketNumber(ticket.ticketNumber),
        }),
      );
    });

  const proposals = tickets.filter(
    (x) => x.status === "ALTERNATIVE_PROPOSED" && x.associateName === name,
  );

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 py-3 pb-28 sm:px-4">
      <Link
        href="/"
        className="flex min-h-12 items-center justify-between rounded-xl bg-white px-4 font-semibold"
      >
        <span>
          {name}, {zoneLabel(locale, zone)}
        </span>
        <span className="text-sm text-blue-700 underline underline-offset-4">
          {t("editIdentity")}
        </span>
      </Link>

      {proposals.length > 0 && (
        <div className="sticky top-[calc(6rem+env(safe-area-inset-top))] z-20 flex max-h-[65dvh] flex-col gap-3 overflow-y-auto rounded-2xl sm:top-[calc(3rem+env(safe-area-inset-top))]">
          {proposals.map((ticket) => (
            <AlternativeBanner
              key={ticket.id}
              ticket={ticket}
              busy={responses.isBusy(ticket.id)}
              onRespond={handleRespond}
            />
          ))}
        </div>
      )}

      <ActiveRequests tickets={tickets} associateName={name} />
      <CatalogFilters filter={filter} />

      {loading && products.length === 0 ? (
        <Loading />
      ) : filter.filtered.length === 0 ? (
        <p className="py-10 text-center text-neutral-600">
          {t(products.length === 0 ? "emptyCatalog" : "noProducts")}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {filter.filtered.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              requestStates={requestStates}
              onRequest={handleRequest}
            />
          ))}
        </div>
      )}
    </main>
  );
}
