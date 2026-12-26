"use client";

import { useEffect, useRef } from "react";
import { useApp } from "@/components/AppProviders";
import { ProductCard, type RequestState } from "@/components/ProductCard";
import { isVariantRequestable } from "@/lib/domain";
import type { Product, Variant } from "@/types/api";

export function ScannedProduct({
  scan,
  product,
  requestStates,
  onRequest,
  onClose,
}: {
  /** Nouvel objet à chaque scan : rescanner le même article redonne le focus. */
  scan: { matchedVariantId: number | null };
  product: Product;
  requestStates: Readonly<Record<number, RequestState>>;
  onRequest: (product: Product, variant: Variant) => void;
  onClose: () => void;
}) {
  const { t } = useApp();
  const sectionRef = useRef<HTMLElement>(null);
  const matched = product.variants.find((v) => v.id === scan.matchedVariantId);

  // Le focus va à la section, pas au bouton : l'Entrée envoyée par une douchette
  // ne doit pas créer de demande à la place de l'associé.
  useEffect(() => {
    sectionRef.current?.focus({ preventScroll: true });
    sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, [scan]);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-labelledby="scanned-title"
      className="scroll-mt-28 rounded-2xl bg-blue-100 p-2 outline-none"
    >
      <div className="flex items-center justify-between pl-2">
        <h2 id="scanned-title" className="font-bold">
          {t("scannedItem")}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="grid size-12 place-items-center rounded-lg text-2xl hover:bg-blue-200"
        >
          <span aria-hidden>×</span>
        </button>
      </div>
      {matched && !isVariantRequestable(matched) && (
        <p role="alert" className="mb-2 rounded-xl bg-red-700 px-4 py-3 font-semibold text-white">
          {t("scannedOut", { size: matched.size, color: matched.color })}
        </p>
      )}
      <ProductCard
        product={product}
        requestStates={requestStates}
        onRequest={onRequest}
        matchedVariantId={scan.matchedVariantId}
      />
    </section>
  );
}
