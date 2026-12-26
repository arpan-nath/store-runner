"use client";

import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { useApp } from "@/components/AppProviders";
import type { ClientErrorCode } from "@/lib/api";
import { errorLabel } from "@/lib/i18n";

export const secondaryButton =
  "min-h-12 rounded-xl border-2 border-neutral-300 bg-white px-4 font-semibold hover:border-neutral-500 disabled:opacity-60";

const control =
  "min-h-12 w-full rounded-xl border-2 border-neutral-300 bg-white px-3 text-base disabled:opacity-60";

export function TextField({
  label,
  value,
  onChange,
  optional = false,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const { t } = useApp();
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
        {optional && <span className="font-normal text-neutral-600"> ({t("optional")})</span>}
      </label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        {...input}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={control}
      />
    </div>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={control}
      >
        {children}
      </select>
    </div>
  );
}

/** Message de validation locale, sinon erreur renvoyée par le serveur. */
export function FormError({
  message = null,
  code,
}: {
  message?: string | null;
  code: ClientErrorCode | null;
}) {
  const { locale, t } = useApp();
  const text =
    message ??
    (code && (code === "NETWORK_ERROR" ? t("networkRetry") : errorLabel(locale, code)));
  if (!text) return null;
  return (
    <p role="alert" className="rounded-xl bg-red-700 px-4 py-3 font-semibold text-white">
      {text}
    </p>
  );
}

export function FormActions({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  const { t } = useApp();
  return (
    <div className="flex gap-2">
      <button
        type="submit"
        disabled={busy}
        aria-busy={busy}
        className="min-h-12 flex-1 rounded-xl bg-blue-700 px-4 font-bold text-white hover:bg-blue-800 disabled:opacity-60"
      >
        {t(busy ? "saving" : "save")}
      </button>
      <button type="button" disabled={busy} onClick={onCancel} className={secondaryButton}>
        {t("dismiss")}
      </button>
    </div>
  );
}

export function LoadFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useApp();
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-xl bg-red-700 px-4 py-1 font-semibold text-white"
    >
      <p className="flex-1">{message}</p>
      <button type="button" onClick={onRetry} className="min-h-12 underline underline-offset-4">
        {t("retry")}
      </button>
    </div>
  );
}
