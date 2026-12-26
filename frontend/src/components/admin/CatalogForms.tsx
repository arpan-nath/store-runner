"use client";

import { useRef, useState, type FormEvent } from "react";
import { FormActions, FormError, secondaryButton, TextField } from "@/components/admin/fields";
import { VariantFields } from "@/components/admin/VariantFields";
import { useApp } from "@/components/AppProviders";
import { useSubmit } from "@/hooks/useSubmit";
import {
  isProductComplete,
  isValidImageUrl,
  parseVariantDraft,
  productDraft,
  productFields,
  productPatch,
  variantDraft,
  variantPatch,
  type ProductDraft,
  type VariantDraft,
} from "@/lib/admin";
import { createProduct, createVariant, updateProduct, updateVariant } from "@/lib/api";
import type { MessageKey } from "@/lib/i18n";
import type { Product, Variant } from "@/types/api";

interface FormProps {
  onDone: () => void;
  onCancel: () => void;
}

const formStyle =
  "flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-neutral-50 p-4";

/** Création (avec variantes initiales facultatives) sans `product`, modification sinon. */
export function ProductForm({ product, onDone, onCancel }: FormProps & { product?: Product }) {
  const { t, toast } = useApp();
  const { busy, error, clearError, submit } = useSubmit();
  const [invalid, setInvalid] = useState<MessageKey | null>(null);
  const [draft, setDraft] = useState(() => productDraft(product));
  /** Valeurs à l'ouverture : une mise à jour reçue ensuite ne doit pas être annulée. */
  const [initial] = useState(product);
  const [variants, setVariants] = useState<{ key: number; draft: VariantDraft }[]>([]);
  const nextKey = useRef(0);

  const clearMessages = () => {
    setInvalid(null);
    clearError();
  };
  const field = (key: keyof ProductDraft) => ({
    value: draft[key],
    onChange: (value: string) => {
      clearMessages();
      setDraft((current) => ({ ...current, [key]: value }));
    },
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isProductComplete(draft)) {
      setInvalid("productRequired");
      return;
    }
    if (!isValidImageUrl(draft.imageUrl)) {
      setInvalid("productImageInvalid");
      return;
    }
    if (initial) {
      const patch = productPatch(initial, draft);
      if (Object.keys(patch).length === 0) {
        onCancel();
        return;
      }
      if (!(await submit(() => updateProduct(initial.id, patch)))) return;
    } else {
      const parsed = variants.flatMap((item) => parseVariantDraft(item.draft) ?? []);
      if (parsed.length !== variants.length) {
        setInvalid("variantInvalid");
        return;
      }
      const body = {
        ...productFields(draft),
        ...(parsed.length > 0 ? { variants: parsed } : {}),
      };
      if (!(await submit(() => createProduct(body)))) return;
    }
    toast("success", t(initial ? "productUpdated" : "productCreated", { name: draft.name.trim() }));
    onDone();
  };

  return (
    <form
      noValidate
      aria-label={product ? t("editItem", { name: product.name }) : t("productAdd")}
      onSubmit={(event) => void handleSubmit(event)}
      className={formStyle}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={t("productName")} maxLength={180} {...field("name")} />
        <TextField
          label={t("productSku")}
          maxLength={64}
          autoCapitalize="characters"
          {...field("sku")}
        />
        <TextField label={t("productBrand")} maxLength={120} {...field("brand")} />
        <TextField label={t("productCategory")} maxLength={80} {...field("category")} />
        <TextField
          label={t("productImage")}
          optional
          maxLength={512}
          inputMode="url"
          {...field("imageUrl")}
        />
      </div>

      {!product && (
        <>
          {variants.map((item, index) => (
            <fieldset key={item.key} className="rounded-xl border border-neutral-300 p-3">
              <legend className="px-1 font-bold">{t("variantNumber", { n: index + 1 })}</legend>
              <VariantFields
                draft={item.draft}
                onChange={(next) => {
                  clearMessages();
                  setVariants((list) =>
                    list.map((other) => (other.key === item.key ? { ...other, draft: next } : other)),
                  );
                }}
              />
              <button
                type="button"
                onClick={() => {
                  clearMessages();
                  setVariants((list) => list.filter((other) => other.key !== item.key));
                }}
                className="mt-2 min-h-12 font-semibold text-red-700 underline underline-offset-4"
              >
                {t("variantRemove", { n: index + 1 })}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            onClick={() => {
              const key = ++nextKey.current;
              setVariants((list) => [...list, { key, draft: variantDraft() }]);
            }}
            className={secondaryButton}
          >
            {t("variantAdd")}
          </button>
        </>
      )}

      <FormError message={invalid && t(invalid)} code={error} />
      <FormActions busy={busy} onCancel={onCancel} />
    </form>
  );
}

/** Ajout à `product` sans `variant`, modification sinon. */
export function VariantForm({
  product,
  variant,
  onDone,
  onCancel,
}: FormProps & { product: Product; variant?: Variant }) {
  const { t, toast } = useApp();
  const { busy, error, clearError, submit } = useSubmit();
  const [invalid, setInvalid] = useState(false);
  const [draft, setDraft] = useState(() => variantDraft(variant));
  /** Valeurs à l'ouverture : un mouvement de stock reçu ensuite ne doit pas être annulé. */
  const [initial] = useState(variant);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next = parseVariantDraft(draft);
    if (!next) {
      setInvalid(true);
      return;
    }
    if (initial) {
      const patch = variantPatch(initial, next);
      if (Object.keys(patch).length === 0) {
        onCancel();
        return;
      }
      if (!(await submit(() => updateVariant(initial.id, patch)))) return;
    } else if (!(await submit(() => createVariant(product.id, next)))) {
      return;
    }
    toast("success", t(initial ? "variantUpdated" : "variantCreated", { sku: next.variantSku }));
    onDone();
  };

  return (
    <form
      noValidate
      aria-label={
        variant
          ? t("editItem", { name: variant.variantSku })
          : t("variantAddTo", { name: product.name })
      }
      onSubmit={(event) => void handleSubmit(event)}
      className={formStyle}
    >
      <VariantFields
        draft={draft}
        onChange={(next) => {
          setInvalid(false);
          clearError();
          setDraft(next);
        }}
      />
      <FormError message={invalid ? t("variantInvalid") : null} code={error} />
      <FormActions busy={busy} onCancel={onCancel} />
    </form>
  );
}
