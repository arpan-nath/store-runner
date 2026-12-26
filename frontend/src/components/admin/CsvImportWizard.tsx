"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  CsvImportResult,
  CsvIssues,
  CsvPreview,
  FIELD_LABELS,
} from "@/components/admin/CsvImportReport";
import { FormError, secondaryButton, SelectField } from "@/components/admin/fields";
import { useApp } from "@/components/AppProviders";
import { useSubmit } from "@/hooks/useSubmit";
import { importInventory } from "@/lib/admin";
import { ApiClientError } from "@/lib/api";
import {
  assignColumn,
  buildImportItems,
  CSV_FIELDS,
  CsvError,
  decodeCsv,
  detectMapping,
  downloadCsvTemplate,
  MAX_CSV_ROWS,
  missingRequiredFields,
  parseCsv,
  REQUIRED_CSV_FIELDS,
  type CsvErrorCode,
  type CsvMapping,
  type ParsedCsv,
} from "@/lib/csv";
import type { MessageKey } from "@/lib/i18n";
import type { InventoryImportMode, InventoryImportResponse } from "@/types/api";

type Step = 1 | 2 | 3;

const STEP_TITLES: Record<Step, MessageKey> = {
  1: "csvStepFile",
  2: "csvStepMapping",
  3: "csvStepImport",
};

const MODES: { id: InventoryImportMode; label: MessageKey }[] = [
  { id: "UPSERT", label: "csvModeUpsert" },
  { id: "STOCK_ONLY", label: "csvModeStock" },
];

const FILE_ERRORS: Record<CsvErrorCode, MessageKey> = {
  EMPTY_FILE: "csvEmpty",
  NO_ROWS: "csvNoRows",
  TOO_MANY_ROWS: "csvTooManyRows",
  MALFORMED: "csvMalformed",
};

const primaryButton =
  "min-h-12 rounded-xl bg-blue-700 px-4 font-bold text-white hover:bg-blue-800 disabled:opacity-60";

interface LoadedFile {
  name: string;
  csv: ParsedCsv;
  mapping: CsvMapping;
}

interface FileFailure {
  message: MessageKey;
  rowCount: number;
}

/** Le type MIME d'un `.csv` varie selon le système (Excel l'enregistre à son nom sous Windows). */
function isCsvFile(file: File): boolean {
  return /\.csv$/i.test(file.name) || file.type === "text/csv";
}

export function CsvImportWizard({
  onImported,
  onClose,
}: {
  /** Le catalogue a changé, ou a pu changer si le serveur n'a pas répondu. */
  onImported: () => void;
  onClose: () => void;
}) {
  const { locale, t, toast } = useApp();
  const { busy, error, clearError, submit } = useSubmit();
  const [step, setStep] = useState<Step>(1);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [failure, setFailure] = useState<FileFailure | null>(null);
  const [reading, setReading] = useState(false);
  const [mode, setMode] = useState<InventoryImportMode>("UPSERT");
  const [result, setResult] = useState<InventoryImportResponse | null>(null);
  /** Nature du dernier envoi, pour le libellé d'attente et le message d'erreur. */
  const [dryRun, setDryRun] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  /** Seule la dernière lecture demandée compte. */
  const lastRead = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const build = useMemo(() => file && buildImportItems(file.csv.rows, file.mapping), [file]);
  const missing = file ? missingRequiredFields(file.mapping) : [];

  const goTo = (next: Step) => {
    setStep(next);
    heading.current?.focus();
  };

  /** Un résultat du serveur ne vaut que pour le fichier, le mapping et le mode envoyés. */
  const invalidate = () => {
    setResult(null);
    clearError();
  };

  const reset = () => {
    lastRead.current += 1;
    setReading(false);
    setFile(null);
    setFailure(null);
    setMode("UPSERT");
    invalidate();
    goTo(1);
  };

  const loadFile = async (source: File) => {
    const id = ++lastRead.current;
    const isCurrent = () => mounted.current && lastRead.current === id;
    setFile(null);
    setFailure(null);
    invalidate();
    if (!isCsvFile(source)) {
      setReading(false);
      setFailure({ message: "csvNotCsv", rowCount: 0 });
      return;
    }
    setReading(true);
    try {
      const csv = parseCsv(decodeCsv(await source.arrayBuffer()));
      if (isCurrent()) setFile({ name: source.name, csv, mapping: detectMapping(csv.headers) });
    } catch (cause) {
      if (!isCurrent()) return;
      setFailure(
        cause instanceof CsvError
          ? { message: FILE_ERRORS[cause.code], rowCount: cause.rowCount }
          : { message: "csvUnreadable", rowCount: 0 },
      );
    } finally {
      if (isCurrent()) setReading(false);
    }
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    const dropped = event.dataTransfer.files[0];
    if (dropped) void loadFile(dropped);
  };

  const send = async (simulate: boolean) => {
    if (!build || build.issues.length > 0) return;
    setDryRun(simulate);
    setResult(null);
    await submit(async () => {
      try {
        const response = await importInventory({ mode, dryRun: simulate, items: build.items });
        if (mounted.current) setResult(response);
        if (simulate) return;
        if (response.applied) {
          toast(
            "success",
            t("csvImportedToast", {
              created: response.variantsCreated,
              updated: response.variantsUpdated,
            }),
          );
          onImported();
        } else if (!mounted.current) {
          toast("error", t("csvRejected"));
        }
      } catch (cause) {
        // Sans réponse, l'import a pu aboutir : le catalogue affiché n'est plus fiable.
        if (!simulate && cause instanceof ApiClientError && cause.code === "NETWORK_ERROR") {
          onImported();
          if (!mounted.current) toast("error", t("csvImportUnknown"));
        }
        throw cause;
      }
    });
  };

  const imported = result?.applied === true && !result.dryRun;
  const canSend = !busy && !imported && build !== null && build.issues.length === 0;

  return (
    <section
      aria-label={t("csvTitle")}
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">{t("csvTitle")}</h2>
          <h3 ref={heading} tabIndex={-1} className="text-neutral-600 outline-none">
            {t(STEP_TITLES[step])}
          </h3>
        </div>
        <button type="button" disabled={busy} onClick={onClose} className={secondaryButton}>
          {t("close")}
        </button>
      </div>

      {step === 1 && (
        <>
          <div
            data-testid="csv-dropzone"
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-neutral-400 bg-white px-4 py-8 text-center"
          >
            <p>{t("csvDrop")}</p>
            <label className="flex min-h-12 cursor-pointer items-center rounded-xl bg-blue-700 px-4 font-bold text-white focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-700 hover:bg-blue-800">
              {t("csvChoose")}
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(event) => {
                  const chosen = event.target.files?.[0];
                  // Permet de reprendre le même fichier après correction.
                  event.target.value = "";
                  if (chosen) void loadFile(chosen);
                }}
              />
            </label>
            <p className="text-sm text-neutral-600">{t("csvLimit", { max: MAX_CSV_ROWS })}</p>
          </div>
          <button
            type="button"
            // Excel en français attend le point-virgule.
            onClick={() => downloadCsvTemplate(locale === "fr" ? ";" : ",")}
            className={secondaryButton}
          >
            {t("csvTemplate")}
          </button>
          {reading && <p role="status">{t("csvReading")}</p>}
          <FormError
            message={failure && t(failure.message, { n: failure.rowCount, max: MAX_CSV_ROWS })}
            code={null}
          />
          {file && (
            <dl className="grid gap-2 rounded-xl border border-neutral-200 bg-white p-3 sm:grid-cols-3">
              <Detail label={t("csvFile")} value={file.name} />
              <Detail label={t("csvRows")} value={String(file.csv.rows.length)} />
              <Detail
                label={t("csvDelimiter")}
                value={t(file.csv.delimiter === ";" ? "csvSemicolon" : "csvComma")}
              />
            </dl>
          )}
        </>
      )}

      {step === 2 && file && (
        <>
          <p>{t("csvMappingHint")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {CSV_FIELDS.map((field) => (
              <SelectField
                key={field}
                label={`${t(FIELD_LABELS[field])} (${t(
                  REQUIRED_CSV_FIELDS.includes(field) ? "csvRequired" : "optional",
                )})`}
                value={String(file.mapping[field] ?? "")}
                onChange={(value) => {
                  invalidate();
                  const column = value === "" ? null : Number(value);
                  setFile({ ...file, mapping: assignColumn(file.mapping, field, column) });
                }}
              >
                <option value="">{t("csvNotMapped")}</option>
                {file.csv.headers.map((header, index) => (
                  <option key={index} value={index}>
                    {header || t("csvColumn", { n: index + 1 })}
                  </option>
                ))}
              </SelectField>
            ))}
          </div>
          <fieldset className="rounded-xl border border-neutral-300 p-3">
            <legend className="px-1 font-bold">{t("csvMode")}</legend>
            {MODES.map(({ id, label }) => (
              <label key={id} className="flex min-h-12 items-center gap-3">
                <input
                  type="radio"
                  name="csv-import-mode"
                  value={id}
                  checked={mode === id}
                  onChange={() => {
                    invalidate();
                    setMode(id);
                  }}
                  className="size-5 shrink-0"
                />
                {t(label)}
              </label>
            ))}
          </fieldset>
          <FormError
            message={
              missing.length > 0
                ? t("csvMissingFields", {
                    fields: missing.map((field) => t(FIELD_LABELS[field])).join(", "),
                  })
                : null
            }
            code={null}
          />
        </>
      )}

      {step === 3 && file && build && (
        <>
          <CsvPreview rows={file.csv.rows} mapping={file.mapping} />
          {build.issues.length > 0 && <CsvIssues issues={build.issues} />}
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={!canSend}
              aria-busy={busy && dryRun}
              onClick={() => void send(true)}
              className={secondaryButton}
            >
              {t(busy && dryRun ? "csvSimulating" : "csvSimulate")}
            </button>
            <button
              type="button"
              disabled={!canSend}
              aria-busy={busy && !dryRun}
              onClick={() => void send(false)}
              className={primaryButton}
            >
              {t(busy && !dryRun ? "csvImporting" : "csvImportNow")}
            </button>
          </div>
          <FormError
            message={error === "NETWORK_ERROR" && !dryRun ? t("csvImportUnknown") : null}
            code={error}
          />
          {result && <CsvImportResult result={result} />}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        {step > 1 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => goTo(step === 3 ? 2 : 1)}
            className={secondaryButton}
          >
            {t("csvBack")}
          </button>
        )}
        {(file || failure) && (
          <button type="button" disabled={busy} onClick={reset} className={secondaryButton}>
            {t("csvReset")}
          </button>
        )}
        {step < 3 && (
          <button
            type="button"
            disabled={!file || (step === 2 && missing.length > 0)}
            onClick={() => goTo(step === 1 ? 2 : 3)}
            className={`${primaryButton} ml-auto`}
          >
            {t("csvNext")}
          </button>
        )}
      </div>
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-neutral-600">{label}</dt>
      <dd className="font-bold break-all">{value}</dd>
    </div>
  );
}
