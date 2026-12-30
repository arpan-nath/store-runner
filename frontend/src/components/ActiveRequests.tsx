"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { useApp, useRealtime } from "@/components/AppProviders";
import { Elapsed, StatusBadge } from "@/components/ui";
import {
  formatTicketNumber,
  handoverTarget,
  requestKey,
  resolveTicketVariant,
  type LiveTicket,
} from "@/lib/domain";
import { errorLabel, zoneLabel, type MessageKey } from "@/lib/i18n";
import type { QueuedRequest } from "@/lib/outbox";
import type { OutboxFailure } from "@/lib/outboxStore";

function queuedStatus({ phase, reason }: QueuedRequest): MessageKey {
  if (phase !== "waiting") return phase;
  return reason === "server" ? "waitingServer" : "waitingNetwork";
}

const QUEUED_STYLE: Record<QueuedRequest["phase"], { card: string; badge: string }> = {
  sending: { card: "border-neutral-200", badge: "bg-neutral-200 text-neutral-900" },
  waiting: { card: "border-amber-400", badge: "bg-amber-400 text-neutral-950" },
  expired: { card: "border-red-700", badge: "bg-red-700 text-white" },
  cancelling: { card: "border-neutral-200", badge: "bg-neutral-200 text-neutral-900" },
  unconfirmed: { card: "border-red-700", badge: "bg-red-700 text-white" },
};

const isCancellation = ({ phase }: QueuedRequest) =>
  phase === "cancelling" || phase === "unconfirmed";

const CANCEL_BUTTON =
  "min-h-12 w-full rounded-lg border-2 border-neutral-300 font-semibold text-red-700 hover:border-red-700";

/** L'associé tranche : la même demande ou la même annulation repart, ou la carte s'en va. */
function Decision({
  retry,
  remove,
  warning,
}: {
  retry: { text: string; label: string; onClick: () => void };
  remove: { text: string; label: string; onClick: () => void };
  /** Conséquence de `remove`, lue avec le bouton. */
  warning?: string;
}) {
  const warningId = useId();
  return (
    <div className="mt-2 grid grid-cols-2 gap-2">
      <button
        type="button"
        onClick={retry.onClick}
        aria-label={retry.label}
        className="min-h-12 w-full rounded-lg bg-neutral-900 font-semibold text-white"
      >
        {retry.text}
      </button>
      <button
        type="button"
        onClick={remove.onClick}
        aria-label={remove.label}
        aria-describedby={warning ? warningId : undefined}
        className={CANCEL_BUTTON}
      >
        {remove.text}
      </button>
      {warning && (
        <p id={warningId} className="col-span-2 text-sm font-semibold text-red-800">
          {warning}
        </p>
      )}
    </div>
  );
}

export function ActiveRequests({
  tickets,
  queued,
  failed,
  onDismiss,
  onCancelQueued,
  onResend,
  associateName,
  isCancelling,
  onCancel,
}: {
  tickets: LiveTicket[];
  /** Demandes et annulations de l'associé pas encore confirmées par le serveur. */
  queued: QueuedRequest[];
  /** Demandes refusées, affichées jusqu'à ce que l'associé les masque. */
  failed: OutboxFailure[];
  onDismiss: (id: string) => void;
  onCancelQueued: (id: string) => void;
  onResend: (id: string) => void;
  associateName: string;
  isCancelling: (ticketId: number) => boolean;
  onCancel: (ticket: LiveTicket) => void;
}) {
  const { locale, t } = useApp();
  const { products } = useRealtime();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const visible =
    scope === "mine" ? tickets.filter((x) => x.associateName === associateName) : tickets;
  // Une seule carte par demande : dès que son ticket est affiché, il porte aussi l'annulation.
  const shownKeys = new Set(visible.map(requestKey));
  const cards = queued.filter(({ id }) => !shownKeys.has(id));
  const cancellations = new Map(queued.filter(isCancellation).map((x) => [x.id, x]));

  const unconfirmed = ({ id, item, refusal }: QueuedRequest) => {
    const label = t("itemLabel", item);
    return (
      <>
        <p className="mt-1 text-sm font-medium text-red-800">
          {refusal ? errorLabel(locale, refusal) : t("unconfirmedHint")}
        </p>
        <Decision
          retry={{
            text: t("retry"),
            label: t("retryCancelLabel", { item: label }),
            onClick: () => onResend(id),
          }}
          remove={{
            text: t("remove"),
            label: t("removeCancelLabel", { item: label }),
            onClick: () => onDismiss(id),
          }}
          warning={t("mayStayActive")}
        />
      </>
    );
  };

  // Le navigateur garde la carte déjà calée en place : sans ce retour au début, une demande
  // ajoutée en tête resterait cachée à gauche. Rien d'autre ne touche au défilement.
  const listRef = useRef<HTMLUListElement>(null);
  const cardIds = cards.map(({ id }) => id).join(" ");
  const knownQueued = useRef<string[]>([]);
  useLayoutEffect(() => {
    const ids = cardIds ? cardIds.split(" ") : [];
    const added = ids.some((id) => !knownQueued.current.includes(id));
    knownQueued.current = ids;
    if (added && listRef.current) listRef.current.scrollLeft = 0;
  }, [cardIds]);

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
          {failed.map(({ id, item, body, code, cancelling }) => (
            <li key={id} className="rounded-xl border-2 border-red-700 bg-red-50 p-3">
              <span className="inline-block rounded-md bg-red-700 px-2 py-1 text-xs font-bold text-white">
                {t(cancelling ? "cancelFailed" : "sendFailed")}
              </span>
              <p className="mt-1 font-semibold">{item.productName}</p>
              <p className="text-sm text-neutral-700">
                {t("size")} {item.size}, {item.color}, {zoneLabel(locale, body.zoneLabel)}
              </p>
              <p className="mt-1 font-medium text-red-800">
                {cancelling ? t("cancelUnconfirmed") : errorLabel(locale, code)}
              </p>
              {cancelling && (
                <p className="mt-1 text-sm font-semibold text-red-800">{t("mayStayActive")}</p>
              )}
              <button
                type="button"
                onClick={() => onDismiss(id)}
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
      {visible.length === 0 && cards.length === 0 ? (
        <p className="py-3 text-neutral-600">{t("noActiveRequests")}</p>
      ) : (
        <ul
          ref={listRef}
          className="-mx-3 flex snap-x scroll-px-3 gap-2 overflow-x-auto px-3 pb-2"
        >
          {cards.map((request) => {
            const { id, item, body, createdAt, phase, memoryOnly } = request;
            const label = t("itemLabel", item);
            return (
              <li
                key={id}
                className={`w-60 shrink-0 snap-start rounded-xl border bg-white p-3 ${QUEUED_STYLE[phase].card}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`inline-block min-w-0 rounded-md px-2 py-1 text-xs font-bold ${QUEUED_STYLE[phase].badge}`}
                  >
                    {t(queuedStatus(request))}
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
                {memoryOnly && phase !== "sending" && (
                  <p className="mt-1 text-sm font-semibold text-amber-900">{t("keepAppOpen")}</p>
                )}
                {phase === "expired" && (
                  <Decision
                    retry={{
                      text: t("resend"),
                      label: t("resendLabel", { item: label }),
                      onClick: () => onResend(id),
                    }}
                    remove={{
                      text: t("remove"),
                      label: t("removeLabel", { item: label }),
                      onClick: () => onCancelQueued(id),
                    }}
                  />
                )}
                {phase === "unconfirmed" && unconfirmed(request)}
                {(phase === "sending" || phase === "waiting") && (
                  <button
                    type="button"
                    onClick={() => onCancelQueued(id)}
                    aria-label={t("cancelQueuedLabel", { item: label })}
                    className={`mt-2 ${CANCEL_BUTTON}`}
                  >
                    {t("cancelRequest")}
                  </button>
                )}
              </li>
            );
          })}
          {visible.map((ticket) => {
            const item = resolveTicketVariant(
              ticket,
              handoverTarget(ticket) === "alternative" ? "alternative" : "requested",
              products,
            );
            const cancellation = cancellations.get(requestKey(ticket) ?? "");
            const isBusy = isCancelling(ticket.id) || cancellation?.phase === "cancelling";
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
                {cancellation?.memoryOnly && (
                  <p className="mt-1 text-sm font-semibold text-amber-900">{t("keepAppOpen")}</p>
                )}
                {cancellation?.phase === "unconfirmed" ? (
                  <>
                    <p className="mt-2 inline-block rounded-md bg-red-700 px-2 py-1 text-xs font-bold text-white">
                      {t("unconfirmed")}
                    </p>
                    {unconfirmed(cancellation)}
                  </>
                ) : (
                  (isBusy ||
                    (ticket.status === "PENDING" && ticket.associateName === associateName)) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onCancel(ticket)}
                      aria-label={t("cancelRequestLabel", {
                        number: formatTicketNumber(ticket.ticketNumber),
                      })}
                      className={`mt-2 disabled:opacity-60 ${CANCEL_BUTTON}`}
                    >
                      {t(isBusy ? "cancelling" : "cancelRequest")}
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
