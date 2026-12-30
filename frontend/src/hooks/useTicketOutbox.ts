"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StoreRealtime } from "@/hooks/useStoreRealtime";
import { outboxOwner, startOutbox, type Outbox, type OutboxView } from "@/lib/outbox";
import type { OutboxFailure, OutboxItem } from "@/lib/outboxStore";
import type { StaffProfile, Ticket, TicketStatus } from "@/types/api";

export interface TicketOutbox extends OutboxView {
  /** Enregistre la demande sur l'appareil, puis l'envoie. N'échoue pas. */
  send: Outbox["send"];
  cancel: Outbox["cancel"];
  cancelDelivered: Outbox["cancelDelivered"];
  resend: Outbox["resend"];
  /** Masque un échec ou une annulation non confirmée, lus par l'associé. */
  dismiss: Outbox["dismiss"];
}

export interface OutboxNotices {
  sent: (ticket: Ticket, item: OutboxItem) => void;
  failed: (failure: OutboxFailure) => void;
  cancelled: (item: OutboxItem, ticket: Ticket | null) => void;
  taken: (item: OutboxItem, status: TicketStatus | null) => void;
  unconfirmed: (item: OutboxItem) => void;
}

const EMPTY: OutboxView = { queued: [], failed: [] };

/** File d'envoi de l'employé connecté, active sur toutes les pages. */
export function useTicketOutbox(
  staff: StaffProfile | null,
  token: string | null,
  realtime: StoreRealtime,
  notify: OutboxNotices,
): TicketOutbox {
  const owner = staff && token ? outboxOwner(staff) : null;
  const { connection, syncCount, tickets, onTicketEvent } = realtime;
  const [view, setView] = useState<OutboxView>(EMPTY);
  const outbox = useRef<Outbox | null>(null);
  const latest = useRef({ realtime, notify });

  useEffect(() => {
    latest.current = { realtime, notify };
  }, [notify, realtime]);

  // Un nouveau jeton (reconnexion) relance l'envoi, même pour le même employé.
  useEffect(() => {
    if (owner === null || token === null) return;
    const current = startOutbox({
      owner,
      onChange: setView,
      onDelivered: (ticket, item) => {
        latest.current.realtime.applyTicket(ticket);
        latest.current.notify.sent(ticket, item);
      },
      onFailed: (failure) => latest.current.notify.failed(failure),
      onCancelled: (item, ticket) => {
        if (ticket) latest.current.realtime.applyTicket(ticket);
        latest.current.notify.cancelled(item, ticket);
      },
      onTicket: (ticket) => latest.current.realtime.applyTicket(ticket),
      onTaken: (item, status) => latest.current.notify.taken(item, status),
      onUnconfirmed: (item) => latest.current.notify.unconfirmed(item),
      // Un refus rend le stock affiché douteux ; une livraison prouve que le réseau est revenu.
      onSettled: ({ failed }) => {
        const { syncFailed, resync } = latest.current.realtime;
        if (failed || syncFailed) void resync();
      },
    });
    outbox.current = current;
    return () => {
      current.stop();
      outbox.current = null;
      setView(EMPTY);
    };
  }, [owner, token]);

  // Tickets actifs, quelle que soit leur source. `owner` et `token` : une file neuve les relit.
  useEffect(() => {
    if (owner !== null && token !== null) outbox.current?.observe(tickets);
  }, [owner, tickets, token]);

  // Un ticket annulé ou clos n'entre pas dans `tickets` : seul l'événement le montre.
  useEffect(
    () => onTicketEvent((_kind, ticket) => outbox.current?.observe([ticket])),
    [onTicketEvent],
  );

  useEffect(() => {
    if (connection !== "connected") return;
    outbox.current?.trustNetwork();
    outbox.current?.recover();
  }, [connection]);

  useEffect(() => {
    if (syncCount === 0 || !outbox.current) return;
    const { syncFailed, syncedSince } = latest.current.realtime;
    // Une seule des deux lectures suffit à prouver le réseau, pas le retour du serveur.
    if (outbox.current.trustNetwork()) outbox.current.flush();
    // `syncedSince` : une reconnexion et sa relecture ne font qu'une relance.
    else if (!syncFailed) outbox.current.recover(syncedSince);
  }, [syncCount]);

  const send = useCallback<Outbox["send"]>(async (request, item) => {
    if (!outbox.current) throw new Error("send requires an authenticated session");
    const outcome = await outbox.current.send(request, item);
    // Jeton renouvelé pendant l'enregistrement : la nouvelle file a pu lire trop tôt.
    if (outcome === "stopped") outbox.current?.flush();
    return outcome;
  }, []);
  const cancel = useCallback<Outbox["cancel"]>(async (id) => outbox.current?.cancel(id), []);
  const cancelDelivered = useCallback<Outbox["cancelDelivered"]>(
    async (ticket, item) => outbox.current?.cancelDelivered(ticket, item),
    [],
  );
  const resend = useCallback<Outbox["resend"]>(async (id) => outbox.current?.resend(id), []);
  const dismiss = useCallback<Outbox["dismiss"]>((id) => outbox.current?.dismiss(id), []);

  return useMemo(
    () => ({ ...view, send, cancel, cancelDelivered, resend, dismiss }),
    [cancel, cancelDelivered, dismiss, resend, send, view],
  );
}
