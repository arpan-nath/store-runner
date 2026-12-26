"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp, useRealtime } from "@/components/AppProviders";
import { getProductAlternatives } from "@/lib/api";
import { formatTicketNumber, liveAlternatives, resolveTicketVariant } from "@/lib/domain";
import type { Ticket, Variant } from "@/types/api";

interface AlternativeDrawerProps {
  ticket: Ticket;
  busy: boolean;
  onPropose: (ticket: Ticket, variant: Variant) => void;
  onClose: () => void;
}

export function AlternativeDrawer({ ticket, busy, onPropose, onClose }: AlternativeDrawerProps) {
  const { t, toastError } = useApp();
  const { products } = useRealtime();
  const [items, setItems] = useState<Variant[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);

  const requested = resolveTicketVariant(ticket, "requested", products);
  const productId = requested?.productId;
  const { requestedVariantId } = ticket;

  // Conservé dans une ref : un changement de langue ne doit pas relancer la requête.
  const reportError = useRef(toastError);
  useEffect(() => {
    reportError.current = toastError;
  }, [toastError]);

  useEffect(() => {
    if (productId === undefined) return;
    let cancelled = false;
    getProductAlternatives(productId, requestedVariantId)
      .then((response) => {
        if (!cancelled) setItems(response.items);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFailed(true);
        reportError.current(error);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, productId, requestedVariantId]);

  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>("button:not(:disabled)");
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      if (event.shiftKey && (current === first || current === panelRef.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first?.focus();
      }
    },
    [onClose],
  );

  const options = items && liveAlternatives(items, products);

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 sm:items-center"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="alternatives-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="flex max-h-[85dvh] w-full max-w-xl flex-col rounded-t-2xl bg-white text-neutral-900 outline-none sm:rounded-2xl"
      >
        <div className="flex items-start gap-3 p-4 pb-2">
          <div className="flex-1">
            <h2 id="alternatives-title" className="text-xl font-extrabold">
              {t("altDrawerTitle")}
            </h2>
            {requested && (
              <p className="text-neutral-600">
                {formatTicketNumber(ticket.ticketNumber)} {requested.product.name},{" "}
                {requested.size}, {requested.color}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="grid size-12 place-items-center rounded-lg text-3xl hover:bg-neutral-100"
          >
            <span aria-hidden>×</span>
          </button>
        </div>

        <div className="overflow-y-auto p-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {failed || productId === undefined ? (
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
              className="min-h-14 w-full rounded-xl border-2 border-neutral-800 font-bold"
            >
              {t("retry")}
            </button>
          ) : options === null ? (
            <p className="py-8 text-center">{t("loading")}</p>
          ) : options.length === 0 ? (
            <p className="py-8 text-center font-medium">{t("noAlternatives")}</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {options.map((variant) => (
                <li key={variant.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPropose(ticket, variant)}
                    aria-label={t("proposeVariant", { size: variant.size, color: variant.color })}
                    className="flex min-h-18 w-full items-center justify-between gap-3 rounded-xl border-2 border-violet-700 px-4 py-2 text-left hover:bg-violet-50 disabled:opacity-60"
                  >
                    <span>
                      <span className="block text-xl font-extrabold">{variant.size}</span>
                      <span className="font-medium">{variant.color}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-lg font-bold">
                        {variant.locationCode ?? t("noLocation")}
                      </span>
                      <span className="text-sm text-emerald-800">
                        {t("inStock", { n: variant.stockQuantity })}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
