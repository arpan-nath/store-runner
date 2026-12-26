"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useApp } from "@/components/AppProviders";
import { filterProducts, listCategories } from "@/lib/domain";
import type { Product } from "@/types/api";

export interface CatalogFilter {
  query: string;
  setQuery: (query: string) => void;
  category: string | null;
  setCategory: (category: string | null) => void;
  categories: string[];
  filtered: Product[];
}

export function useCatalogFilter(products: Product[]): CatalogFilter {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query);
  const categories = useMemo(() => listCategories(products), [products]);
  const filtered = useMemo(
    () => filterProducts(products, deferredQuery, category),
    [products, deferredQuery, category],
  );
  return { query, setQuery, category, setCategory, categories, filtered };
}

export function CatalogFilters({
  filter,
  onScan,
}: {
  filter: CatalogFilter;
  /** Affiche le bouton Scanner à côté de la recherche. */
  onScan?: () => void;
}) {
  const { t } = useApp();
  const { query, setQuery, category, setCategory, categories } = filter;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("search")}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
            enterKeyHint="search"
            className="min-h-13 w-full rounded-xl border-2 border-neutral-300 bg-white pr-14 pl-4 text-base text-neutral-900 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("clearSearch")}
              className="absolute inset-y-0 right-0 grid w-13 place-items-center text-2xl text-neutral-600"
            >
              <span aria-hidden>×</span>
            </button>
          )}
        </div>
        {onScan && (
          <button
            type="button"
            onClick={onScan}
            className="flex min-h-13 shrink-0 items-center gap-2 rounded-xl bg-blue-700 px-4 font-bold text-white hover:bg-blue-800"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M7 8v8M10.5 8v8M14 8v8M17 8v8" />
            </svg>
            {t("scan")}
          </button>
        )}
      </div>
      {categories.length > 1 && (
        <div
          role="group"
          aria-label={t("categories")}
          className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]"
        >
          {[null, ...categories].map((value) => (
            <button
              key={value ?? "*"}
              type="button"
              aria-pressed={category === value}
              onClick={() => setCategory(value)}
              className={`min-h-12 shrink-0 rounded-full border-2 px-4 font-semibold first-letter:uppercase ${
                category === value
                  ? "border-neutral-900 bg-neutral-900 text-white"
                  : "border-neutral-300 bg-white text-neutral-800"
              }`}
            >
              {value ?? t("all")}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
