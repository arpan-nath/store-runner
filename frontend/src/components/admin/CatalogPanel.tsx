"use client";

import { useState } from "react";
import { CsvImportWizard } from "@/components/admin/CsvImportWizard";
import { ProductForm, VariantForm } from "@/components/admin/CatalogForms";
import { LoadFailure, secondaryButton } from "@/components/admin/fields";
import { useApp, useRealtime } from "@/components/AppProviders";
import { CatalogFilters, useCatalogFilter } from "@/components/CatalogFilters";
import { Loading, ProductThumb } from "@/components/ui";
import { isVariantRequestable, sortVariants } from "@/lib/domain";
import type { Product } from "@/types/api";

/** S'appuie sur le catalogue temps réel (`GET /products?storeId=`), relu après chaque envoi. */
export function CatalogPanel() {
  const { t } = useApp();
  const { products, loading, syncFailed, resync } = useRealtime();
  const filter = useCatalogFilter(products);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const empty = products.length === 0;

  return (
    <>
      {adding ? (
        <ProductForm
          onDone={() => {
            setAdding(false);
            void resync();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="min-h-13 rounded-xl bg-blue-700 px-4 font-bold text-white hover:bg-blue-800"
        >
          {t("productAdd")}
        </button>
      )}
      {importing ? (
        <CsvImportWizard onImported={() => void resync()} onClose={() => setImporting(false)} />
      ) : (
        <button type="button" onClick={() => setImporting(true)} className={secondaryButton}>
          {t("csvImport")}
        </button>
      )}
      <CatalogFilters filter={filter} />

      {empty && loading ? (
        <Loading />
      ) : empty && syncFailed ? (
        <LoadFailure message={t("catalogFailed")} onRetry={() => void resync()} />
      ) : filter.filtered.length === 0 ? (
        <p className="py-10 text-center text-neutral-600">
          {t(empty ? "emptyCatalog" : "noProducts")}
        </p>
      ) : (
        filter.filtered.map((product) => (
          <ProductSection key={product.id} product={product} onChanged={() => void resync()} />
        ))
      )}
    </>
  );
}

/** Un seul formulaire ouvert par produit. */
type OpenForm = "product" | "newVariant" | number | null;

function ProductSection({ product, onChanged }: { product: Product; onChanged: () => void }) {
  const { t } = useApp();
  const [open, setOpen] = useState<OpenForm>(null);
  const close = () => setOpen(null);
  const done = () => {
    close();
    onChanged();
  };

  return (
    <section
      aria-label={product.name}
      className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-3"
    >
      <div className="flex items-center gap-3">
        <ProductThumb name={product.name} imageUrl={product.imageUrl} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-bold">{product.name}</h2>
          <p className="text-sm text-neutral-600">
            {product.brand}, {product.category}
          </p>
          <p className="text-sm break-all text-neutral-600">{product.sku}</p>
        </div>
        <button
          type="button"
          aria-label={t("editItem", { name: product.name })}
          onClick={() => setOpen("product")}
          className={secondaryButton}
        >
          {t("edit")}
        </button>
      </div>
      {open === "product" && <ProductForm product={product} onDone={done} onCancel={close} />}

      {product.variants.length === 0 ? (
        <p className="text-neutral-600">{t("noVariants")}</p>
      ) : (
        <ul className="divide-y divide-neutral-200">
          {sortVariants(product.variants).map((variant) => (
            <li key={variant.id} aria-label={variant.variantSku} className="flex flex-col gap-3 py-2">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    {t("size")} {variant.size}, {variant.color}
                  </p>
                  <p className="text-sm break-all text-neutral-600">{variant.variantSku}</p>
                  <p className="text-sm">
                    {variant.locationCode || t("noLocation")} ·{" "}
                    {t("inStock", { n: variant.stockQuantity })}
                    {!isVariantRequestable(variant) && (
                      <span className="font-bold text-red-700"> · {t("notRequestable")}</span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={t("editItem", { name: variant.variantSku })}
                  onClick={() => setOpen(variant.id)}
                  className={secondaryButton}
                >
                  {t("edit")}
                </button>
              </div>
              {open === variant.id && (
                <VariantForm
                  product={product}
                  variant={variant}
                  onDone={done}
                  onCancel={close}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {open === "newVariant" ? (
        <VariantForm product={product} onDone={done} onCancel={close} />
      ) : (
        <button
          type="button"
          aria-label={t("variantAddTo", { name: product.name })}
          onClick={() => setOpen("newVariant")}
          className={secondaryButton}
        >
          {t("variantAdd")}
        </button>
      )}
    </section>
  );
}
