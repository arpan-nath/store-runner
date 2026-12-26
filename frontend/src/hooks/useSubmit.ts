"use client";

import { useCallback, useRef, useState } from "react";
import { ApiClientError, type ClientErrorCode } from "@/lib/api";

/** Envoi de formulaire : un seul à la fois, avec le code d'erreur à afficher sur place. */
export function useSubmit(): {
  busy: boolean;
  error: ClientErrorCode | null;
  clearError: () => void;
  /** Vrai si l'action a réussi. */
  submit: (action: () => Promise<unknown>) => Promise<boolean>;
} {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ClientErrorCode | null>(null);

  const submit = useCallback(async (action: () => Promise<unknown>) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.code : "INTERNAL_ERROR");
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { busy, error, clearError, submit };
}
