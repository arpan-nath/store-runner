"use client";

import { useState } from "react";
import { useApp, useRealtime } from "@/components/AppProviders";
import { CatalogFilters, useCatalogFilter } from "@/components/CatalogFilters";
import { RequireAuth } from "@/components/RequireAuth";
import { Loading, ProductThumb } from "@/components/ui";
import { useAction } from "@/hooks/useAction";
import { patchVariantStock } from "@/lib/api";
import { isVariantRequestable, sortVariants, stockPatchFor } from "@/lib/domain";
import type { PatchStockRequest, Variant } from "@/types/api";

/** Valeurs attendues après le PATCH (§4.4), affichées sans attendre la réponse. */
function preview(patch: PatchStockRequest): Partial<Variant> {
  if (patch.stockQuantity === undefined) return { isAvailable: patch.isAvailable };
  return {
    stockQuantity: patch.stockQuantity,
    isAvailable: patch.isAvailable ?? patch.stockQuantity > 0,
  };
}

export function StockView() {
  return (
    <RequireAuth path="/stock">
      <StockScreen />
    </RequireAuth>
  );
}

function StockScreen() {
  const { t } = useApp();
  const { products, loading, applyVariant } = useRealtime();
  const { isBusy, run } = useAction();
  const filter = useCatalogFilter(products);
  const [previews, setPreviews] = useState<Record<number, Partial<Variant>>>({});

  const patchStock = async (variant: Variant, patch: PatchStockRequest) => {
    if (isBusy(variant.id)) return;
    setPreviews((prev) => ({ ...prev, [variant.id]: preview(patch) }));
    await run(variant.id, async () => applyVariant(await patchVariantStock(variant.id, patch)));
    setPreviews((prev) => {
      const next = { ...prev };
      delete next[variant.id];
      return next;
    });
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 pb-28 sm:px-4">
      <h1 className="text-2xl font-extrabold">{t("stockTitle")}</h1>
      <CatalogFilters filter={filter} />

      {loading && products.length === 0 ? (
        <Loading />
      ) : filter.filtered.length === 0 ? (
        <p className="py-10 text-center text-neutral-600">
          {t(products.length === 0 ? "emptyCatalog" : "noProducts")}
        </p>
      ) : (
        filter.filtered.map((product) => (
          <section
            key={product.id}
            aria-label={product.name}
            className="rounded-2xl border border-neutral-200 bg-white p-3"
          >
            <div className="flex items-center gap-3 pb-3">
              <ProductThumb name={product.name} imageUrl={product.imageUrl} />
              <div className="min-w-0">
                <h2 className="text-lg leading-tight font-bold">{product.name}</h2>
                <p className="text-sm text-neutral-600">{product.brand}</p>
              </div>
            </div>
            <ul className="divide-y divide-neutral-200">
              {sortVariants(product.variants).map((variant) => (
                <VariantRow
                  key={variant.id}
                  variant={{ ...variant, ...previews[variant.id] }}
                  busy={isBusy(variant.id)}
                  onPatch={(patch) => void patchStock(variant, patch)}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </main>
  );
}

const stepButton =
  "grid size-13 place-items-center rounded-xl border-2 border-neutral-800 bg-white text-lg font-bold hover:bg-neutral-100 disabled:border-neutral-300 disabled:text-neutral-400";

function VariantRow({
  variant,
  busy,
  onPatch,
}: {
  variant: Variant;
  busy: boolean;
  onPatch: (patch: PatchStockRequest) => void;
}) {
  const { t } = useApp();
  const { stockQuantity, isAvailable, variantSku } = variant;
  const requestable = isVariantRequestable(variant);
  const setQuantity = (next: number) => onPatch(stockPatchFor(variant, next));

  return (
    <li
      aria-busy={busy}
      className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:justify-between"
    >
      <div className="flex items-start justify-between gap-3 md:flex-1">
        <div className="min-w-0">
          <p className="text-lg font-bold">
            {t("size")} {variant.size}, {variant.color}
          </p>
          <p className="text-sm break-all text-neutral-600">{variantSku}</p>
          <p className="text-sm font-semibold">{variant.locationCode ?? t("noLocation")}</p>
        </div>
        <span
          className={`shrink-0 rounded-md px-2 py-1 text-xs font-bold ${
            requestable ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"
          }`}
        >
          {t(requestable ? "requestable" : "notRequestable")}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || stockQuantity <= 0}
          onClick={() => setQuantity(stockQuantity - 1)}
          aria-label={t("removeOne", { sku: variantSku })}
          className={stepButton}
        >
          −1
        </button>
        <output
          aria-label={t("quantity")}
          className="w-10 text-center text-2xl font-extrabold tabular-nums"
        >
          {stockQuantity}
        </output>
        <button
          type="button"
          disabled={busy}
          onClick={() => setQuantity(stockQuantity + 1)}
          aria-label={t("addOne", { sku: variantSku })}
          className={stepButton}
        >
          +1
        </button>
        <button
          type="button"
          disabled={busy || (stockQuantity === 0 && !isAvailable)}
          onClick={() => setQuantity(0)}
          aria-label={t("setZero", { sku: variantSku })}
          className={stepButton}
        >
          0
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={isAvailable}
          aria-label={t("toggleAvailability", { sku: variantSku })}
          disabled={busy}
          onClick={() => onPatch({ isAvailable: !isAvailable })}
          className={`min-h-13 min-w-32 flex-1 rounded-xl px-3 font-bold md:flex-none ${
            isAvailable ? "bg-emerald-700 text-white" : "bg-neutral-200 text-neutral-900"
          }`}
        >
          {t(isAvailable ? "available" : "unavailable")}
        </button>
      </div>
    </li>
  );
}
