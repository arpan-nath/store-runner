"use client";

import { memo } from "react";
import { useApp } from "@/components/AppProviders";
import { ProductThumb } from "@/components/ui";
import { isVariantRequestable, sortVariants } from "@/lib/domain";
import type { Product, Variant } from "@/types/api";

/** `queued` : gardée sur l'appareil, pas encore reçue par le serveur. */
export type RequestState = "sending" | "sent" | "queued";

interface ProductCardProps {
  product: Product;
  requestStates: Readonly<Record<number, RequestState>>;
  onRequest: (product: Product, variant: Variant) => void;
  /** Variante désignée par un scan, mise en avant. */
  matchedVariantId?: number | null;
}

export const ProductCard = memo(function ProductCard({
  product,
  requestStates,
  onRequest,
  matchedVariantId = null,
}: ProductCardProps) {
  const sorted = sortVariants(product.variants);
  // La variante scannée passe en tête : visible sans défiler, à portée de pouce.
  const variants = [
    ...sorted.filter((v) => v.id === matchedVariantId),
    ...sorted.filter((v) => v.id !== matchedVariantId),
  ];
  return (
    <article className="rounded-2xl border border-neutral-200 bg-white p-3">
      <div className="mb-3 flex items-center gap-3">
        <ProductThumb name={product.name} imageUrl={product.imageUrl} />
        <div className="min-w-0">
          <h3 className="text-lg leading-tight font-bold">{product.name}</h3>
          <p className="text-sm text-neutral-600">
            {product.brand} <span className="break-all">{product.sku}</span>
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {variants.map((variant) => (
          <VariantButton
            key={variant.id}
            product={product}
            variant={variant}
            state={requestStates[variant.id]}
            onRequest={onRequest}
            matched={variant.id === matchedVariantId}
          />
        ))}
      </div>
    </article>
  );
});

function VariantButton({
  product,
  variant,
  state,
  onRequest,
  matched,
}: {
  product: Product;
  variant: Variant;
  state: RequestState | undefined;
  onRequest: ProductCardProps["onRequest"];
  matched: boolean;
}) {
  const { t } = useApp();
  const requestable = isVariantRequestable(variant);
  const label = { product: product.name, size: variant.size, color: variant.color };

  const caption = !requestable
    ? t("outOfStock")
    : state
      ? t(state)
      : t("inStock", { n: variant.stockQuantity });

  return (
    <button
      type="button"
      disabled={!requestable || state !== undefined}
      aria-current={matched ? "true" : undefined}
      aria-busy={state === "sending"}
      aria-label={t(requestable ? "requestVariant" : "variantUnavailable", label)}
      onClick={() => onRequest(product, variant)}
      className={`flex min-h-16 flex-col items-start justify-center rounded-xl border-2 px-3 py-2 text-left ${
        matched ? "col-span-full min-h-20 ring-4 ring-blue-400" : ""
      } ${
        !requestable
          ? "cursor-not-allowed border-dashed border-neutral-300 bg-neutral-100 text-neutral-500"
          : state === "sent"
            ? "border-emerald-700 bg-emerald-700 text-white"
            : state === "queued"
              ? "border-amber-500 bg-amber-100 text-amber-950"
              : state === "sending"
                ? "border-blue-700 bg-blue-100 text-blue-900"
                : "border-neutral-800 bg-white text-neutral-900 active:bg-blue-700 active:text-white"
      }`}
    >
      <span className={`leading-tight ${requestable ? "" : "line-through"}`}>
        <span className="text-lg font-extrabold">{variant.size}</span>{" "}
        <span className="font-medium">{variant.color}</span>
      </span>
      <span
        className={`text-sm font-semibold ${requestable && !state ? "text-emerald-800" : ""}`}
      >
        {caption}
      </span>
      {matched && (
        <span className="mt-1 rounded-md bg-blue-700 px-2 py-0.5 text-xs font-bold text-white">
          {t("scannedVariant")}
        </span>
      )}
    </button>
  );
}
