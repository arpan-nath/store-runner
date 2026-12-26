"use client";

import { useApp } from "@/components/AppProviders";
import { TextField } from "@/components/admin/fields";
import type { VariantDraft } from "@/lib/admin";

/** Longueurs maximales : `docs/schema.sql`. */
export function VariantFields({
  draft,
  onChange,
}: {
  draft: VariantDraft;
  onChange: (draft: VariantDraft) => void;
}) {
  const { t } = useApp();
  const set = (patch: Partial<VariantDraft>) => onChange({ ...draft, ...patch });
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <TextField
        label={t("variantSku")}
        value={draft.variantSku}
        maxLength={80}
        autoCapitalize="characters"
        onChange={(variantSku) => set({ variantSku })}
      />
      <TextField
        label={t("size")}
        value={draft.size}
        maxLength={32}
        onChange={(size) => set({ size })}
      />
      <TextField
        label={t("variantColor")}
        value={draft.color}
        maxLength={64}
        onChange={(color) => set({ color })}
      />
      <TextField
        label={t("quantity")}
        value={draft.stockQuantity}
        inputMode="numeric"
        maxLength={9}
        onChange={(stockQuantity) => set({ stockQuantity })}
      />
      <TextField
        label={t("location")}
        optional
        value={draft.locationCode}
        maxLength={32}
        autoCapitalize="characters"
        onChange={(locationCode) => set({ locationCode })}
      />
      <label className="flex min-h-12 items-center gap-3 self-end font-semibold">
        <input
          type="checkbox"
          checked={draft.isAvailable}
          onChange={(event) => set({ isAvailable: event.target.checked })}
          className="size-6"
        />
        {t("available")}
      </label>
    </div>
  );
}
