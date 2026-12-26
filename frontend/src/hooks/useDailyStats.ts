"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime } from "@/components/AppProviders";
import { getDailyStats } from "@/lib/api";
import type { DailyStatsResponse } from "@/types/api";

export interface DailyStats {
  stats: DailyStatsResponse | null;
  refreshing: boolean;
  failed: boolean;
  refresh: () => Promise<void>;
}

/** Stats du jour, relues à chaque événement ticket, reconnexion ou retour au premier plan. */
export function useDailyStats(storeId: number): DailyStats {
  const { connection, onTicketEvent } = useRealtime();
  const [stats, setStats] = useState<DailyStatsResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const requested = useRef(false);

  /** Une rafale d'événements pendant un GET ne déclenche qu'une seule relecture. */
  const refresh = useCallback(async () => {
    queued.current = true;
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    while (queued.current) {
      queued.current = false;
      try {
        setStats(await getDailyStats(storeId));
        setFailed(false);
      } catch {
        setFailed(true);
      }
    }
    inFlight.current = false;
    setRefreshing(false);
  }, [storeId]);

  useEffect(() => {
    if (requested.current && connection !== "connected") return;
    requested.current = true;
    void refresh();
  }, [connection, refresh]);

  useEffect(() => onTicketEvent(() => void refresh()), [onTicketEvent, refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  return { stats, refreshing, failed, refresh };
}
