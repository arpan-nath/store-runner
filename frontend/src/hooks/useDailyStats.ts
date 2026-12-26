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
  const mounted = useRef(true);

  /** Une rafale d'événements pendant un GET ne déclenche qu'une seule relecture. */
  const refresh = useCallback(async () => {
    queued.current = true;
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    while (queued.current) {
      if (!mounted.current) break;
      queued.current = false;
      try {
        const next = await getDailyStats(storeId);
        if (!mounted.current) break;
        setStats(next);
        setFailed(false);
      } catch {
        if (!mounted.current) break;
        setFailed(true);
      }
    }
    inFlight.current = false;
    if (mounted.current) setRefreshing(false);
  }, [storeId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
