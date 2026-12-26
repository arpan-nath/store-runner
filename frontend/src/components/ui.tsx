"use client";

import Image from "next/image";
import { useState } from "react";
import { useApp } from "@/components/AppProviders";
import { useNow } from "@/hooks/useNow";
import { elapsedLevel, formatElapsed, type ElapsedLevel } from "@/lib/domain";
import { statusLabel } from "@/lib/i18n";
import type { TicketStatus } from "@/types/api";

const STATUS_STYLE: Record<TicketStatus, string> = {
  PENDING: "bg-blue-700 text-white",
  FOUND: "bg-emerald-700 text-white",
  ALTERNATIVE_PROPOSED: "bg-violet-700 text-white",
  ALTERNATIVE_ACCEPTED: "bg-teal-700 text-white",
  ALTERNATIVE_DECLINED: "bg-orange-700 text-white",
  OUT_OF_STOCK: "bg-red-700 text-white",
  COMPLETED: "bg-neutral-700 text-white",
  CANCELLED: "bg-neutral-700 text-white",
};

export function StatusBadge({ status }: { status: TicketStatus }) {
  const { locale } = useApp();
  return (
    <span
      className={`inline-block rounded-md px-2 py-1 text-xs font-bold whitespace-nowrap ${STATUS_STYLE[status]}`}
    >
      {statusLabel(locale, status)}
    </span>
  );
}

const ELAPSED_STYLE: Record<ElapsedLevel, string> = {
  ok: "bg-neutral-200 text-neutral-900",
  warning: "bg-amber-400 text-neutral-950",
  late: "bg-red-600 text-white",
};

export function Elapsed({ createdAt, large = false }: { createdAt: string; large?: boolean }) {
  const { locale } = useApp();
  const now = useNow();
  const level = elapsedLevel(createdAt, now);
  return (
    <time
      dateTime={createdAt}
      data-level={level}
      className={`inline-block rounded-md px-2 py-1 font-bold whitespace-nowrap tabular-nums ${
        large ? "text-lg" : "text-xs"
      } ${ELAPSED_STYLE[level]}`}
    >
      {formatElapsed(createdAt, now, locale)}
    </time>
  );
}

export function ProductThumb({ name, imageUrl }: { name: string; imageUrl: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <div
      aria-hidden
      className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-neutral-200 text-xl font-bold text-neutral-500"
    >
      {name.charAt(0).toUpperCase()}
      {imageUrl && imageUrl !== failedUrl && (
        <Image
          src={imageUrl}
          alt=""
          fill
          unoptimized
          sizes="64px"
          onError={() => setFailedUrl(imageUrl)}
          className="object-cover"
        />
      )}
    </div>
  );
}

export function Loading() {
  const { t } = useApp();
  return <p className="py-16 text-center font-medium opacity-70">{t("loading")}</p>;
}
