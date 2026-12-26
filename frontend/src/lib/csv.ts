import type { InventoryImportItem } from "@/types/api";

/** Limite d'un import, en-tête exclu. */
export const MAX_CSV_ROWS = 2000;

export type CsvDelimiter = "," | ";";

export interface ParsedCsv {
  delimiter: CsvDelimiter;
  headers: string[];
  /** Lignes de données, sans les lignes vides ; la ligne `n` du serveur est `rows[n - 1]`. */
  rows: string[][];
}

export type CsvErrorCode = "EMPTY_FILE" | "NO_ROWS" | "TOO_MANY_ROWS" | "MALFORMED";

export class CsvError extends Error {
  readonly code: CsvErrorCode;
  readonly rowCount: number;

  constructor(code: CsvErrorCode, rowCount = 0) {
    super(code);
    this.name = "CsvError";
    this.code = code;
    this.rowCount = rowCount;
  }
}

/** UTF-8, sinon Windows-1252 : l'encodage du « CSV » simple d'Excel en français. */
export function decodeCsv(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const isBlank = (record: string[]) => record.every((cell) => cell.trim() === "");

/** Compte les séparateurs hors guillemets sur la première ligne non vide. */
export function detectDelimiter(text: string): CsvDelimiter {
  let commas = 0;
  let semicolons = 0;
  let quoted = false;
  let hasContent = false;
  for (const char of text) {
    if (!quoted && (char === "\n" || char === "\r")) {
      if (hasContent) break;
      continue;
    }
    if (char.trim() !== "") hasContent = true;
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") commas++;
    else if (!quoted && char === ";") semicolons++;
  }
  return semicolons > commas ? ";" : ",";
}

function parseRecords(text: string, delimiter: CsvDelimiter): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;

  const endRecord = () => {
    record.push(field);
    field = "";
    if (!isBlank(record)) records.push(record);
    record = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (text.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
      }
    } else if (char === '"' && field === "") {
      quoted = true;
    } else if (char === delimiter) {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text.charAt(i + 1) === "\n") i++;
      endRecord();
    } else {
      field += char;
    }
  }
  if (quoted) throw new CsvError("MALFORMED");
  endRecord();
  return records;
}

/** Lecture RFC 4180. Lève `CsvError` si le contenu est inexploitable. */
export function parseCsv(input: string): ParsedCsv {
  const text = input.replace(/^\uFEFF/, "");
  // Un octet nul trahit un fichier binaire (classeur Excel renommé, par exemple).
  if (text.includes("\0")) throw new CsvError("MALFORMED");
  const delimiter = detectDelimiter(text);
  const [headers, ...rows] = parseRecords(text, delimiter);
  if (!headers) throw new CsvError("EMPTY_FILE");
  if (rows.length === 0) throw new CsvError("NO_ROWS");
  if (rows.length > MAX_CSV_ROWS) throw new CsvError("TOO_MANY_ROWS", rows.length);
  return { delimiter, headers: headers.map((header) => header.trim()), rows };
}

export type CsvField = keyof InventoryImportItem;

/** Index de la colonne source de chaque champ, `null` si non mappé. */
export type CsvMapping = Record<CsvField, number | null>;

/** Ordre d'affichage. */
export const CSV_FIELDS: readonly CsvField[] = [
  "variantSku",
  "stockQuantity",
  "sku",
  "name",
  "brand",
  "category",
  "size",
  "color",
  "locationCode",
  "imageUrl",
];

export const REQUIRED_CSV_FIELDS: readonly CsvField[] = ["variantSku", "stockQuantity"];

/**
 * Alias normalisés, par priorité décroissante. L'ordre des champs compte : `variantSku` se sert
 * d'abord, donc « sku » ne lui revient qu'en l'absence de colonne de variante dédiée ; sinon la
 * colonne reste libre pour le SKU du produit.
 */
const ALIASES: readonly (readonly [CsvField, readonly string[]])[] = [
  [
    "variantSku",
    ["variantsku", "itemnumber", "upc", "barcode", "codearticle", "codebarre", "sku"],
  ],
  ["sku", ["productsku", "style", "stylecode", "model", "sku"]],
  [
    "stockQuantity",
    // « Variant Inventory Qty » : export Shopify.
    [
      "stockquantity",
      "quantity",
      "qty",
      "onhand",
      "onhandqty",
      "stock",
      "quantite",
      "qte",
      "variantinventoryqty",
    ],
  ],
  ["name", ["name", "productname", "title", "description", "itemdescription", "nom", "produit"]],
  ["brand", ["brand", "vendor", "marque"]],
  ["category", ["category", "department", "dept", "categorie"]],
  ["size", ["size", "taille"]],
  ["color", ["color", "colour", "couleur"]],
  ["locationCode", ["location", "locationcode", "bin", "emplacement"]],
  // « Image Src » : export Shopify.
  ["imageUrl", ["imageurl", "image", "photo", "imagesrc"]],
];

/** « Quantité », « item_number » et « Item Number » : sans accents, casse ni séparateurs. */
export function normalizeHeader(header: string): string {
  return header
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s_.-]+/g, "");
}

export function detectMapping(headers: string[]): CsvMapping {
  const columns = headers.map(normalizeHeader);
  const used = new Set<number>();
  const mapping: CsvMapping = {
    variantSku: null,
    stockQuantity: null,
    sku: null,
    name: null,
    brand: null,
    category: null,
    size: null,
    color: null,
    locationCode: null,
    imageUrl: null,
  };
  for (const [field, aliases] of ALIASES) {
    for (const alias of aliases) {
      const column = columns.findIndex((name, index) => name === alias && !used.has(index));
      if (column === -1) continue;
      mapping[field] = column;
      used.add(column);
      break;
    }
  }
  return mapping;
}

/** Affecte une colonne à un champ, en la retirant du champ qui l'utilisait déjà. */
export function assignColumn(
  mapping: CsvMapping,
  field: CsvField,
  column: number | null,
): CsvMapping {
  const next = { ...mapping };
  if (column !== null) {
    for (const other of CSV_FIELDS) if (next[other] === column) next[other] = null;
  }
  next[field] = column;
  return next;
}

export function missingRequiredFields(mapping: CsvMapping): CsvField[] {
  return REQUIRED_CSV_FIELDS.filter((field) => mapping[field] === null);
}

/** Valeur brute (sans espaces autour) d'un champ ; vide si non mappé ou ligne trop courte. */
export function cellValue(row: string[], mapping: CsvMapping, field: CsvField): string {
  const column = mapping[field];
  return column === null ? "" : (row[column] ?? "").trim();
}

/** Entier positif ou nul, espaces de milliers admis (« 1 250 ») ; `NaN` sinon. */
export function parseQuantity(value: string): number {
  const text = value.trim();
  if (!/^(\d+|\d{1,3}(\s\d{3})+)$/.test(text)) return NaN;
  const digits = text.replace(/\s/g, "");
  return digits.length <= 9 ? Number(digits) : NaN;
}

export type CsvIssueCode = "MISSING_VARIANT_SKU" | "INVALID_STOCK_QUANTITY";

export interface CsvRowIssue {
  /** Numéro de ligne de données à partir de 1, comme les erreurs du serveur. */
  row: number;
  variantSku: string;
  code: CsvIssueCode;
  value: string;
}

const OPTIONAL_FIELDS = [
  "sku",
  "name",
  "brand",
  "category",
  "size",
  "color",
  "locationCode",
  "imageUrl",
] as const satisfies readonly CsvField[];

/**
 * Un article par ligne, dans l'ordre du fichier. S'il reste des `issues`, ne pas envoyer :
 * `NaN` devient `null` en JSON, que le serveur pourrait lire comme un stock à 0.
 */
export function buildImportItems(
  rows: string[][],
  mapping: CsvMapping,
): { items: InventoryImportItem[]; issues: CsvRowIssue[] } {
  const issues: CsvRowIssue[] = [];
  const items = rows.map((cells, index) => {
    const row = index + 1;
    const variantSku = cellValue(cells, mapping, "variantSku");
    const quantity = cellValue(cells, mapping, "stockQuantity");
    const item: InventoryImportItem = { variantSku, stockQuantity: parseQuantity(quantity) };
    for (const field of OPTIONAL_FIELDS) {
      const value = cellValue(cells, mapping, field);
      if (value) item[field] = value;
    }
    if (!variantSku) {
      issues.push({ row, variantSku, code: "MISSING_VARIANT_SKU", value: "" });
    }
    if (Number.isNaN(item.stockQuantity)) {
      issues.push({ row, variantSku, code: "INVALID_STOCK_QUANTITY", value: quantity });
    }
    return item;
  });
  return { items, issues };
}

export const CSV_TEMPLATE_FILENAME = "store-runner-inventory-template.csv";

const TEMPLATE_ROWS = [
  [
    "SKU",
    "Name",
    "Brand",
    "Category",
    "Variant SKU",
    "Size",
    "Color",
    "Stock Quantity",
    "Location Code",
  ],
  ["NK-AIR-MAX-90", "Air Max 90", "Nike", "chaussures", "NK-AIR-MAX-90-8-BLK", "8", "Noir", "4", "B-12"],
  ["NK-AIR-MAX-90", "Air Max 90", "Nike", "chaussures", "NK-AIR-MAX-90-9-BLK", "9", "Noir", "2", "B-12"],
  ["LV-501", "Jean 501 Original", "Levi's", "pantalons", "LV-501-32-IND", "32", "Indigo", "6", "A-03"],
  ["TNF-NUPTSE", "Doudoune Nuptse", "The North Face", "manteaux", "TNF-NUPTSE-M-RED", "M", "Rouge", "0", "C-07"],
];

function escapeCell(value: string): string {
  return /[",;\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function csvTemplate(delimiter: CsvDelimiter = ","): string {
  return TEMPLATE_ROWS.map((row) => `${row.map(escapeCell).join(delimiter)}\r\n`).join("");
}

export function downloadCsvTemplate(delimiter: CsvDelimiter = ","): void {
  // BOM : sans lui, Excel n'ouvre pas le fichier en UTF-8.
  const blob = new Blob([`\uFEFF${csvTemplate(delimiter)}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = CSV_TEMPLATE_FILENAME;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
