"use client";

import { useApp } from "@/components/AppProviders";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { STORE_ID } from "@/lib/config";
import type { PushRole } from "@/types/api";

export function PushToggleButton({
  role,
  subscriberName,
  dark = false,
}: {
  role: PushRole;
  subscriberName?: string;
  dark?: boolean;
}) {
  const { t, toast } = useApp();
  const { status, busy, toggle } = usePushNotifications({
    storeId: STORE_ID,
    role,
    subscriberName,
  });

  if (status === "unsupported" || status === "disabled") {
    return (
      <span className={`px-2 text-sm ${dark ? "text-neutral-400" : "text-neutral-600"}`}>
        {t(status === "unsupported" ? "pushUnsupported" : "pushNotConfigured")}
      </span>
    );
  }

  const subscribed = status === "subscribed";
  const handleToggle = async () => {
    const outcome = await toggle();
    if (outcome !== "ok") toast("error", t(outcome === "denied" ? "pushDenied" : "pushFailed"));
  };

  const on = dark ? "border-white bg-white text-neutral-950" : "border-neutral-900 bg-neutral-900 text-white";
  const off = dark ? "border-neutral-500" : "border-neutral-300 bg-white";

  return (
    <button
      type="button"
      aria-pressed={subscribed}
      aria-busy={busy}
      disabled={busy || status === "checking"}
      onClick={() => void handleToggle()}
      className={`min-h-12 rounded-xl border-2 px-4 font-semibold disabled:opacity-60 ${
        subscribed ? on : off
      }`}
    >
      {t(subscribed ? "pushOn" : "pushOff")}
    </button>
  );
}
