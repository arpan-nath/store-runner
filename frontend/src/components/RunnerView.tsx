"use client";

import { useCallback, useEffect, useState } from "react";
import { AlternativeDrawer } from "@/components/AlternativeDrawer";
import { useApp, useRealtime } from "@/components/AppProviders";
import { useStaff } from "@/components/AuthProvider";
import { PushToggleButton } from "@/components/PushToggleButton";
import { RequireAuth } from "@/components/RequireAuth";
import { TicketCard, type RunnerAction } from "@/components/TicketCard";
import { Loading } from "@/components/ui";
import { useAction } from "@/hooks/useAction";
import {
  completeTicket,
  markTicketFound,
  markTicketOutOfStock,
  proposeTicketAlternative,
} from "@/lib/api";
import {
  canProposeAlternative,
  formatTicketNumber,
  resolveTicketVariant,
  type LiveTicket,
} from "@/lib/domain";
import { connectionLabel, zoneLabel } from "@/lib/i18n";
import { isAudioUnlocked, playChime, unlockAudio } from "@/lib/sound";
import type { Ticket, Variant } from "@/types/api";

const ALERT_MS = 8000;

export function RunnerView() {
  return (
    <RequireAuth path="/runner">
      <div className="flex-1 bg-neutral-800 text-white">
        <RunnerScreen />
      </div>
    </RequireAuth>
  );
}

function RunnerScreen() {
  const { name: runnerName } = useStaff();
  const { profile, updateProfile, locale, t, toast } = useApp();
  const { tickets, products, connection, loading, applyTicket, applyVariant, onTicketEvent } =
    useRealtime();
  const { isBusy, run } = useAction();
  const [alert, setAlert] = useState<Ticket | null>(null);
  const [drawerTicketId, setDrawerTicketId] = useState<number | null>(null);
  const [audioReady, setAudioReady] = useState(isAudioUnlocked);
  const { soundEnabled } = profile;

  useEffect(() => {
    if (audioReady) return;
    const unlock = () => void unlockAudio().then(setAudioReady);
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [audioReady]);

  useEffect(
    () =>
      onTicketEvent((kind, ticket) => {
        if (kind !== "created") return;
        setAlert(ticket);
        if (soundEnabled) playChime();
      }),
    [onTicketEvent, soundEnabled],
  );

  useEffect(() => {
    if (!alert) return;
    const id = window.setTimeout(() => setAlert(null), ALERT_MS);
    return () => window.clearTimeout(id);
  }, [alert]);

  const toggleSound = async () => {
    const next = !soundEnabled;
    updateProfile({ soundEnabled: next });
    if (!next) return;
    setAudioReady(await unlockAudio());
    playChime();
  };

  const handleAction = (ticket: LiveTicket, action: RunnerAction) => {
    if (action === "propose") {
      setDrawerTicketId(ticket.id);
      return;
    }
    const number = formatTicketNumber(ticket.ticketNumber);
    void run(ticket.id, async () => {
      if (action === "found") {
        applyTicket(await markTicketFound(ticket.id, runnerName));
        toast("success", t("doneFound", { number }));
      } else if (action === "outOfStock") {
        const result = await markTicketOutOfStock(ticket.id, runnerName);
        applyTicket(result.ticket);
        applyVariant(result.variant);
        toast("info", t("doneOut", { number }));
      } else {
        applyTicket(await completeTicket(ticket.id, runnerName));
        toast("success", t("doneDelivered", { number }));
      }
    });
  };

  const closeDrawer = useCallback(() => setDrawerTicketId(null), []);

  const handlePropose = (ticket: Ticket, variant: Variant) =>
    void run(ticket.id, async () => {
      applyTicket(await proposeTicketAlternative(ticket.id, runnerName, variant.id));
      closeDrawer();
      toast("success", t("doneProposed", { number: formatTicketNumber(ticket.ticketNumber) }));
    });

  // Le tiroir se ferme de lui-même si un autre runner traite la demande entre-temps.
  const drawerTicket = tickets.find(
    (x) => x.id === drawerTicketId && canProposeAlternative(x.status),
  );
  // Annulée, prise ou disparue après une resynchronisation : la demande n'est plus « nouvelle ».
  const alertIsPending = tickets.some((x) => x.id === alert?.id && x.status === "PENDING");
  const alertItem = alert && resolveTicketVariant(alert, "requested", products);

  return (
    <main className="mx-auto w-full max-w-7xl px-3 py-3 pb-28 sm:px-4">
      <h1 className="sr-only">{t("queue")}</h1>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="text-2xl font-extrabold tabular-nums">
          {t("activeTickets", { n: tickets.length })}
        </p>
        <p className="text-sm font-medium text-neutral-300">{connectionLabel(locale, connection)}</p>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <PushToggleButton role="RUNNER" dark />
          <button
            type="button"
            aria-pressed={soundEnabled}
            onClick={() => void toggleSound()}
            className={`min-h-12 rounded-xl px-4 font-semibold ${
              soundEnabled ? "bg-white text-neutral-950" : "border-2 border-neutral-500"
            }`}
          >
            {t(soundEnabled ? "soundOn" : "soundOff")}
          </button>
        </div>
      </div>

      {soundEnabled && !audioReady && (
        <p className="mb-3 rounded-xl bg-amber-400 px-4 py-3 font-semibold text-neutral-950">
          {t("soundBlocked")}
        </p>
      )}

      {alert && alertIsPending && (
        <div
          key={`alert-${alert.id}`}
          role="alert"
          className="kds-flash mb-3 rounded-xl bg-blue-700 px-4 py-3 text-lg font-bold"
        >
          {t("newTicket", { number: formatTicketNumber(alert.ticketNumber) })}
          <span className="block text-base font-medium">
            {alertItem && `${alertItem.product.name}, ${alertItem.size}, ${alertItem.color}. `}
            {zoneLabel(locale, alert.zoneLabel)}, {alert.associateName}
          </span>
        </div>
      )}

      {loading && tickets.length === 0 ? (
        <Loading />
      ) : tickets.length === 0 ? (
        <div className="py-24 text-center">
          <p className="text-2xl font-bold">{t("emptyQueue")}</p>
          <p className="mt-1 text-neutral-300">{t("emptyQueueHint")}</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tickets.map((ticket) => (
            <TicketCard
              key={ticket.id}
              ticket={ticket}
              busy={isBusy(ticket.id)}
              highlighted={alert?.id === ticket.id}
              onAction={handleAction}
            />
          ))}
        </div>
      )}

      {drawerTicket && (
        <AlternativeDrawer
          key={`drawer-${drawerTicket.id}`}
          ticket={drawerTicket}
          busy={isBusy(drawerTicket.id)}
          onPropose={handlePropose}
          onClose={closeDrawer}
        />
      )}
    </main>
  );
}
