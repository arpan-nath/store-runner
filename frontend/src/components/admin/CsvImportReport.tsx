"use client";

import { useApp } from "@/components/AppProviders";
import {
  cellValue,
  CSV_FIELDS,
  type CsvField,
  type CsvMapping,
  type CsvRowIssue,
} from "@/lib/csv";
import type { MessageKey } from "@/lib/i18n";
import type { InventoryImportResponse } from "@/types/api";

const PREVIEW_ROWS = 10;

export const FIELD_LABELS: Record<CsvField, MessageKey> = {
  variantSku: "variantSku",
  stockQuantity: "quantity",
  sku: "productSku",
  name: "productName",
  brand: "productBrand",
  category: "productCategory",
  size: "size",
  color: "variantColor",
  locationCode: "location",
  imageUrl: "productImage",
};

export function CsvPreview({ rows, mapping }: { rows: string[][]; mapping: CsvMapping }) {
  const { t } = useApp();
  const fields = CSV_FIELDS.filter((field) => mapping[field] !== null);
  const preview = rows.slice(0, PREVIEW_ROWS);
  const title = t("csvPreview", { n: preview.length });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold">{title}</h4>
        <span className="rounded-md bg-neutral-200 px-2 py-1 text-sm font-bold">
          {t("csvRowTotal", { n: rows.length })}
        </span>
      </div>
      {/* Défilement horizontal, accessible au clavier. */}
      <div
        role="group"
        aria-label={title}
        tabIndex={0}
        className="overflow-x-auto rounded-xl border border-neutral-300 bg-white"
      >
        <table aria-label={title} className="w-full text-left text-sm">
          <thead className="bg-neutral-100">
            <tr>
              <th scope="col" className="px-3 py-2">
                {t("csvRow")}
              </th>
              {fields.map((field) => (
                <th key={field} scope="col" className="px-3 py-2 whitespace-nowrap">
                  {t(FIELD_LABELS[field])}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200">
            {preview.map((row, index) => (
              <tr key={index}>
                <th scope="row" className="px-3 py-2 tabular-nums">
                  {index + 1}
                </th>
                {fields.map((field) => (
                  <td key={field} className="max-w-60 truncate px-3 py-2">
                    {cellValue(row, mapping, field)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface RowProblem {
  row: number;
  variantSku: string;
  code: string;
  message: string;
}

function RowProblems({ title, problems }: { title: string; problems: RowProblem[] }) {
  const { t } = useApp();
  return (
    <div className="flex flex-col gap-2">
      <h4 className="font-bold text-red-700">{title}</h4>
      <ul
        aria-label={title}
        tabIndex={0}
        className="max-h-80 divide-y divide-neutral-200 overflow-y-auto rounded-xl border border-red-300 bg-white px-3"
      >
        {problems.map((problem, index) => (
          <li key={index} className="py-2 text-sm">
            <p className="font-bold break-all">
              {t("csvRow")} {problem.row}
              {problem.variantSku && ` · ${problem.variantSku}`}
            </p>
            <p>
              <code className="font-semibold break-all text-red-700">{problem.code}</code>{" "}
              {problem.message}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Lignes que le serveur ne pourrait pas interpréter, repérées avant l'envoi. */
export function CsvIssues({ issues }: { issues: CsvRowIssue[] }) {
  const { t } = useApp();
  return (
    <RowProblems
      title={t("csvIssues", { n: issues.length })}
      problems={issues.map(({ row, variantSku, code, value }) => ({
        row,
        variantSku,
        code,
        message: t(code === "MISSING_VARIANT_SKU" ? "csvIssueSku" : "csvIssueStock", { value }),
      }))}
    />
  );
}

const COUNTERS = [
  ["totalRows", "csvTotalRows"],
  ["productsCreated", "csvProductsCreated"],
  ["variantsCreated", "csvVariantsCreated"],
  ["variantsUpdated", "csvVariantsUpdated"],
  ["skipped", "csvSkipped"],
] as const satisfies readonly (readonly [keyof InventoryImportResponse, MessageKey])[];

export function CsvImportResult({ result }: { result: InventoryImportResponse }) {
  const { t } = useApp();
  const { dryRun, applied, errors } = result;
  const success = dryRun ? errors.length === 0 : applied;
  const message: MessageKey = dryRun
    ? success
      ? "csvSimulated"
      : "csvSimulatedErrors"
    : success
      ? "csvApplied"
      : "csvRejected";
  return (
    <div className="flex flex-col gap-3">
      <p
        role={success ? "status" : "alert"}
        className={`rounded-xl px-4 py-3 font-semibold text-white ${
          success ? "bg-emerald-700" : "bg-red-700"
        }`}
      >
        {t(message)}
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {COUNTERS.map(([key, label]) => (
          <div key={key} className="rounded-xl border border-neutral-200 bg-white p-3">
            <dt className="text-sm text-neutral-600">{t(label)}</dt>
            <dd className="text-2xl font-extrabold tabular-nums">{result[key]}</dd>
          </div>
        ))}
      </dl>
      {errors.length > 0 && (
        <RowProblems title={t("csvErrors", { n: errors.length })} problems={errors} />
      )}
    </div>
  );
}
