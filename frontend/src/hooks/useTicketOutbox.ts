"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StoreRealtime } from "@/hooks/useStoreRealtime";
import type { ApiClientError } from "@/lib/api";
import { outboxOwner, startOutbox, type Outbox, type OutboxView } from "@/lib/outbox";
import type { StaffProfile, Ticket } from "@/types/api";

export interface TicketOutbox extends OutboxView {
  /** Enregistre la demande sur l'appareil, puis l'envoie. N'échoue pas. */
  send: Outbox["send"];
  /** Masque un échec lu par l'associé. */
  dismiss: Outbox["dismiss"];
}

const EMPTY: OutboxView = { queued: [], failed: [] };

/** File d'envoi de l'employé connecté, active sur toutes les pages. */
export function useTicketOutbox(
  staff: StaffProfile | null,
  token: string | null,
  realtime: StoreRealtime,
  notify: { sent: (ticket: Ticket) => void; failed: (error: ApiClientError) => void },
): TicketOutbox {
  const owner = staff && token ? outboxOwner(staff) : null;
  const { connection } = realtime;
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
      onDelivered: (ticket) => {
        latest.current.realtime.applyTicket(ticket);
        latest.current.notify.sent(ticket);
      },
      onFailed: (error) => latest.current.notify.failed(error),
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

  useEffect(() => {
    if (connection === "connected") outbox.current?.flush();
  }, [connection]);

  const send = useCallback<Outbox["send"]>(async (request, item) => {
    if (!outbox.current) throw new Error("send requires an authenticated session");
    const outcome = await outbox.current.send(request, item);
    // Jeton renouvelé pendant l'enregistrement : la nouvelle file a pu lire trop tôt.
    if (outcome === "stopped") outbox.current?.flush();
    return outcome;
  }, []);
  const dismiss = useCallback<Outbox["dismiss"]>((id) => outbox.current?.dismiss(id), []);

  return useMemo(() => ({ ...view, send, dismiss }), [dismiss, send, view]);
}
