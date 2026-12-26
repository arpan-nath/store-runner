"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getVapidPublicKey, subscribePush, unsubscribePush } from "@/lib/api";
import {
  isPushSupported,
  subscriptionKeys,
  urlBase64ToUint8Array,
  usesServerKey,
} from "@/lib/push";
import type { PushRole } from "@/types/api";

export type PushStatus =
  | "checking"
  /** Le navigateur ne gère pas le Web Push. */
  | "unsupported"
  /** Le serveur n'a pas de clé VAPID. */
  | "disabled"
  | "unsubscribed"
  | "subscribed";

/** `ok` couvre aussi un serveur non configuré : le statut l'indique déjà. */
export type PushOutcome = "ok" | "denied" | "failed";

export interface PushNotifications {
  status: PushStatus;
  busy: boolean;
  subscribe: () => Promise<PushOutcome>;
  unsubscribe: () => Promise<PushOutcome>;
  toggle: () => Promise<PushOutcome>;
}

async function fetchServerKey(): Promise<string | null> {
  const { enabled, publicKey } = await getVapidPublicKey();
  return enabled && publicKey ? publicKey : null;
}

export function usePushNotifications({
  storeId,
  role,
  subscriberName,
}: {
  storeId: number;
  role: PushRole;
  subscriberName?: string;
}): PushNotifications {
  const [status, setStatus] = useState<PushStatus>("checking");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const register = useCallback(
    (subscription: PushSubscription) =>
      subscribePush({
        storeId,
        role,
        subscriberName,
        endpoint: subscription.endpoint,
        keys: subscriptionKeys(subscription),
      }),
    [role, storeId, subscriberName],
  );

  useEffect(() => {
    if (!isPushSupported()) {
      setStatus("unsupported");
      return;
    }
    let cancelled = false;
    const check = async () => {
      let next: PushStatus = "unsubscribed";
      try {
        const publicKey = await fetchServerKey();
        if (!publicKey) {
          next = "disabled";
        } else {
          const registration = await navigator.serviceWorker.getRegistration();
          const subscription = await registration?.pushManager.getSubscription();
          if (subscription && usesServerKey(subscription, publicKey)) {
            next = "subscribed";
            // Un appareil n'a qu'un abonnement : on le rattache au poste et au prénom
            // actuels, qui ont pu changer depuis l'activation.
            if (!cancelled) await register(subscription).catch(() => undefined);
          }
        }
      } catch {
        // Réseau indisponible : le bouton reste actif et relira la clé au toucher.
      }
      if (!cancelled) setStatus(next);
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [register]);

  const exclusive = useCallback(async (action: () => Promise<PushOutcome>) => {
    if (inFlight.current) return "ok";
    inFlight.current = true;
    setBusy(true);
    try {
      return await action();
    } catch {
      return "failed";
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  const subscribe = useCallback(
    () =>
      exclusive(async () => {
        if (!isPushSupported()) return "ok";
        // En premier : Safari exige que la demande suive directement le toucher.
        if ((await Notification.requestPermission()) !== "granted") return "denied";

        const publicKey = await fetchServerKey();
        if (!publicKey) {
          setStatus("disabled");
          return "ok";
        }
        await navigator.serviceWorker.register("/sw.js");
        const { pushManager } = await navigator.serviceWorker.ready;
        const existing = await pushManager.getSubscription();
        if (existing && !usesServerKey(existing, publicKey)) await existing.unsubscribe();

        const subscription = await pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
        try {
          await register(subscription);
        } catch (error) {
          // Inconnu du serveur, l'abonnement afficherait « activé » sans rien recevoir.
          await subscription.unsubscribe();
          throw error;
        }
        setStatus("subscribed");
        return "ok";
      }),
    [exclusive, register],
  );

  const unsubscribe = useCallback(
    () =>
      exclusive(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription) {
          // Même si le serveur ne répond pas, couper côté navigateur suffit à ne plus
          // rien recevoir : l'endpoint devient invalide.
          await unsubscribePush({ endpoint: subscription.endpoint }).catch(() => undefined);
          await subscription.unsubscribe();
        }
        setStatus("unsubscribed");
        return "ok";
      }),
    [exclusive],
  );

  const toggle = status === "subscribed" ? unsubscribe : subscribe;
  return { status, busy, subscribe, unsubscribe, toggle };
}
