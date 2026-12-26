import type { PushSubscribeRequest } from "@/types/api";

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** Clé publique VAPID (base64url, sans remplissage) au format de `pushManager.subscribe`. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function subscriptionKeys(
  subscription: Pick<PushSubscription, "toJSON">,
): PushSubscribeRequest["keys"] {
  const { p256dh, auth } = subscription.toJSON().keys ?? {};
  if (!p256dh || !auth) throw new Error("Push subscription without encryption keys");
  return { p256dh, auth };
}

/** Faux si l'abonnement a été créé avec une autre clé VAPID : il ne recevra plus rien. */
export function usesServerKey(subscription: PushSubscription, publicKey: string): boolean {
  const current = subscription.options?.applicationServerKey;
  if (!current) return true;
  const bytes = new Uint8Array(current);
  const expected = urlBase64ToUint8Array(publicKey);
  return bytes.length === expected.length && bytes.every((byte, i) => byte === expected[i]);
}
