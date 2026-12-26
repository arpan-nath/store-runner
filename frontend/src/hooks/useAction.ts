"use client";

import { useCallback, useRef, useState } from "react";
import { useApp, useRealtime } from "@/components/AppProviders";

export interface ActionRunner {
  isBusy: (key: number) => boolean;
  /**
   * Exécute une seule action à la fois par clé (anti double-tap). En cas d'échec :
   * message à l'écran et resynchronisation, car l'état affiché n'est plus fiable.
   */
  run: (key: number, action: () => Promise<void>) => Promise<boolean>;
}

export function useAction(): ActionRunner {
  const { toastError } = useApp();
  const { resync } = useRealtime();
  const inFlight = useRef(new Set<number>());
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());

  const run = useCallback(
    async (key: number, action: () => Promise<void>) => {
      if (inFlight.current.has(key)) return false;
      inFlight.current.add(key);
      setBusy(new Set(inFlight.current));
      try {
        await action();
        return true;
      } catch (error) {
        toastError(error);
        void resync();
        return false;
      } finally {
        inFlight.current.delete(key);
        setBusy(new Set(inFlight.current));
      }
    },
    [resync, toastError],
  );

  const isBusy = useCallback((key: number) => busy.has(key), [busy]);
  return { isBusy, run };
}
