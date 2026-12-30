"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ActiveRequests } from "@/components/ActiveRequests";
import { AlternativeBanner } from "@/components/AlternativeBanner";
import { useApp, useOutbox, useRealtime } from "@/components/AppProviders";
import { useStaff } from "@/components/AuthProvider";
import { CatalogFilters, useCatalogFilter, type CatalogFilter } from "@/components/CatalogFilters";
import { ProductCard, type RequestState } from "@/components/ProductCard";
import { PushToggleButton } from "@/components/PushToggleButton";
import { RequireAuth } from "@/components/RequireAuth";
import { ScannedProduct } from "@/components/ScannedProduct";
import { ScannerModal } from "@/components/ScannerModal";
import { Loading } from "@/components/ui";
import { useAction } from "@/hooks/useAction";
import {
  ApiClientError,
  cancelTicket,
  lookupProductByCode,
  respondToAlternative,
} from "@/lib/api";
import {
  formatTicketNumber,
  isVariantRequestable,
  requestKey,
  resolveTicketVariant,
} from "@/lib/domain";
import { zoneLabel } from "@/lib/i18n";
import { FLOOR_ZONES } from "@/lib/storage";
import type { Product, Ticket, Variant } from "@/types/api";

/** La variante reste verrouillée un instant après l'envoi : un double tap ne crée pas de doublon. */
const SENT_LOCK_MS = 1500;

/** 409 à l'annulation : le ticket n'est plus `PENDING`, le runner est passé avant. */
function isCancelConflict(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    error.status === 409 &&
    (error.code === "TICKET_CONFLICT" ||
      error.code === "INVALID_TICKET_TRANSITION" ||
      error.code === "TICKET_ALREADY_RESOLVED")
  );
}

interface ScanMatch {
  productId: number;
  matchedVariantId: number | null;
}

export function FloorView() {
  return (
    <RequireAuth path="/floor">
      <FloorScreen />
    </RequireAuth>
  );
}

function FloorScreen() {
  const { name, storeId } = useStaff();
  const { profile, updateProfile, locale, t, toast, toastError } = useApp();
  const zoneSelectId = useId();
  const { tickets, products, loading, applyTicket, applyProduct, onTicketEvent } = useRealtime();
  const { queued, failed, send, cancel, cancelDelivered, resend, dismiss } = useOutbox();
  const responses = useAction();
  const cancellations = useAction();
  const catalog = useCatalogFilter(products);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scan, setScan] = useState<ScanMatch | null>(null);
  /** Incrémenté à la fermeture : une recherche abandonnée ne doit plus rien afficher. */
  const scanSession = useRef(0);
  const [requestStates, setRequestStates] = useState<Record<number, RequestState>>({});
  const { zone } = profile;
  /** Dernier statut vu, y compris après disparition du ticket de la file active. */
  const lastStatusById = useRef(new Map<number, Ticket["status"]>());
  const sentLockTimers = useRef(new Map<number, number>());
  /** Du tap à la fin du verrou, sans attendre le rendu du bouton désactivé. */
  const lockedVariants = useRef(new Set<number>());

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

  const handleRequest = useCallback(
    async (product: Product, variant: Variant) => {
      if (!isVariantRequestable(variant) || lockedVariants.current.has(variant.id)) return;
      lockedVariants.current.add(variant.id);
      const setState = (state: RequestState) =>
        setRequestStates((prev) => ({ ...prev, [variant.id]: state }));
      const unlock = () => {
        lockedVariants.current.delete(variant.id);
        setRequestStates((prev) => {
          const next = { ...prev };
          delete next[variant.id];
          return next;
        });
      };

      setState("sending");
      const outcome = await send(
        { storeId, requestedVariantId: variant.id, associateName: name, zoneLabel: zone },
        { productName: product.name, size: variant.size, color: variant.color },
      );
      if (outcome === "failed" || outcome === "cancelled") {
        unlock();
        return;
      }
      if (outcome === "queued") toast("info", t("requestSaved"));
      if (outcome === "memory") toast("info", t("requestInMemory"));
      setState(outcome === "sent" ? "sent" : "queued");
      sentLockTimers.current.set(variant.id, window.setTimeout(unlock, SENT_LOCK_MS));
    },
    [name, send, storeId, t, toast, zone],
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

  const handleCancel = (ticket: Ticket) => {
    if (requestKey(ticket) !== null) {
      const variant = resolveTicketVariant(ticket, "requested", products);
      void cancelDelivered(ticket, {
        productName: variant?.product.name ?? formatTicketNumber(ticket.ticketNumber),
        size: variant?.size ?? "?",
        color: variant?.color ?? "?",
      });
      return;
    }
    // Ancien ticket, créé sans clé : seul son identifiant permet de l'annuler.
    void cancellations.run(
      ticket.id,
      async () => {
        applyTicket(await cancelTicket(ticket.id, name));
        toast("info", t("ticketCancelled", { number: formatTicketNumber(ticket.ticketNumber) }));
      },
      (error) => (isCancelConflict(error) ? t("cancelConflict") : null),
    );
  };

  const closeScanner = useCallback(() => {
    scanSession.current += 1;
    setScannerOpen(false);
  }, []);

  const handleCode = async (code: string) => {
    const session = scanSession.current;
    try {
      const { product, matchedVariantId } = await lookupProductByCode(storeId, code);
      if (session !== scanSession.current) return;
      applyProduct(product);
      catalog.setQuery("");
      catalog.setCategory(null);
      setScan({ productId: product.id, matchedVariantId });
      closeScanner();
    } catch (error) {
      if (session !== scanSession.current) return;
      if (error instanceof ApiClientError && error.code === "PRODUCT_NOT_FOUND") {
        toast("error", t("itemNotFound"));
      } else {
        toastError(error);
      }
    }
  };

  // Une nouvelle recherche manuelle remplace le résultat du scan.
  const filter: CatalogFilter = {
    ...catalog,
    setQuery: (query) => {
      setScan(null);
      catalog.setQuery(query);
    },
    setCategory: (category) => {
      setScan(null);
      catalog.setCategory(category);
    },
  };
  const scannedProduct = scan && products.find((p) => p.id === scan.productId);
  const listed = scannedProduct
    ? filter.filtered.filter((p) => p.id !== scannedProduct.id)
    : filter.filtered;

  const proposals = tickets.filter(
    (x) => x.status === "ALTERNATIVE_PROPOSED" && x.associateName === name,
  );

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 py-3 pb-28 sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-h-12 flex-1 items-center gap-2 rounded-xl bg-white pl-4">
          <label htmlFor={zoneSelectId} className="text-sm font-medium text-neutral-600">
            {t("zone")}
          </label>
          <select
            id={zoneSelectId}
            value={zone}
            onChange={(event) => updateProfile({ zone: event.target.value })}
            className="min-h-12 min-w-0 flex-1 rounded-xl bg-white px-2 text-base font-semibold"
          >
            {FLOOR_ZONES.map((value) => (
              <option key={value} value={value}>
                {zoneLabel(locale, value)}
              </option>
            ))}
          </select>
        </div>
        <PushToggleButton role="ASSOCIATE" />
      </div>

      {proposals.length > 0 && (
        <div className="sticky top-[calc(6rem+env(safe-area-inset-top))] z-20 flex max-h-[65dvh] flex-col gap-3 overflow-y-auto rounded-2xl lg:top-[calc(3rem+env(safe-area-inset-top))]">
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

      <ActiveRequests
        tickets={tickets}
        queued={queued}
        failed={failed}
        onDismiss={dismiss}
        onCancelQueued={(id) => void cancel(id)}
        onResend={(id) => void resend(id)}
        associateName={name}
        isCancelling={cancellations.isBusy}
        onCancel={handleCancel}
      />
      <CatalogFilters filter={filter} onScan={() => setScannerOpen(true)} />

      {scan && scannedProduct && (
        <ScannedProduct
          scan={scan}
          product={scannedProduct}
          requestStates={requestStates}
          onRequest={handleRequest}
          onClose={() => setScan(null)}
        />
      )}

      {loading && products.length === 0 ? (
        <Loading />
      ) : listed.length === 0 ? (
        !scannedProduct && (
          <p className="py-10 text-center text-neutral-600">
            {t(products.length === 0 ? "emptyCatalog" : "noProducts")}
          </p>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {listed.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              requestStates={requestStates}
              onRequest={handleRequest}
            />
          ))}
        </div>
      )}

      {scannerOpen && <ScannerModal onCode={handleCode} onClose={closeScanner} />}
    </main>
  );
}
