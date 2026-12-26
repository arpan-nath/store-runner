import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assignColumn,
  buildImportItems,
  CSV_FIELDS,
  CsvError,
  csvTemplate,
  decodeCsv,
  detectMapping,
  downloadCsvTemplate,
  missingRequiredFields,
  parseCsv,
  parseQuantity,
  type CsvField,
} from "@/lib/csv";

function errorOf(text: string): CsvError {
  try {
    parseCsv(text);
  } catch (error) {
    if (error instanceof CsvError) return error;
  }
  throw new Error("CsvError expected");
}

/** Champs mappés seulement, avec le nom de la colonne plutôt que son index. */
function detected(headers: string[]): Partial<Record<CsvField, string>> {
  const mapping = detectMapping(headers);
  return Object.fromEntries(
    CSV_FIELDS.flatMap((field) => {
      const column = mapping[field];
      return column === null ? [] : [[field, headers[column]]];
    }),
  );
}

describe("parseCsv", () => {
  it.each([",", ";"] as const)("detects the %s delimiter", (delimiter) => {
    const text = [["sku", "qty"], ["A", "1"], ["B", "2"]]
      .map((row) => row.join(delimiter))
      .join("\n");
    expect(parseCsv(text)).toEqual({
      delimiter,
      headers: ["sku", "qty"],
      rows: [["A", "1"], ["B", "2"]],
    });
  });

  it("ignores quoted delimiters and leading blank lines when detecting", () => {
    const csv = parseCsv('\n  \n"a,b,c,d";qty\nx;1');
    expect(csv.delimiter).toBe(";");
    expect(csv.headers).toEqual(["a,b,c,d", "qty"]);
  });

  it("reads quoted fields: delimiters, escaped quotes and newlines", () => {
    const { rows } = parseCsv('name,note,qty\r\n"Tee, ""V"" neck; blue","line 1\r\nline 2",3\r\n"",x,4');
    expect(rows).toEqual([
      ['Tee, "V" neck; blue', "line 1\r\nline 2", "3"],
      ["", "x", "4"],
    ]);
  });

  it("keeps a quote found inside an unquoted field", () => {
    expect(parseCsv('name,qty\n5" heel,1').rows).toEqual([['5" heel', "1"]]);
  });

  it("strips the BOM, even before a quoted header", () => {
    expect(parseCsv('\uFEFF"sku",qty\nA,1').headers).toEqual(["sku", "qty"]);
  });

  it("handles CRLF and skips blank lines", () => {
    expect(parseCsv("sku,qty\r\n\r\nA,1\r\n   \r\n,\r\nB,2\r\n\r\n").rows).toEqual([
      ["A", "1"],
      ["B", "2"],
    ]);
  });

  it("accepts 2000 rows and refuses 2001", () => {
    const file = (n: number) => `sku,qty\n${"A,1\n".repeat(n)}`;
    expect(parseCsv(file(2000)).rows).toHaveLength(2000);
    expect(errorOf(file(2001))).toMatchObject({ code: "TOO_MANY_ROWS", rowCount: 2001 });
  });

  it.each([
    ["", "EMPTY_FILE"],
    ["\uFEFF\r\n \n", "EMPTY_FILE"],
    ["sku,qty\n", "NO_ROWS"],
    ['sku,qty\n"A,1\n', "MALFORMED"],
    ["PK\u0003\0\0", "MALFORMED"],
  ])("rejects %j as %s", (text, code) => {
    expect(errorOf(text).code).toBe(code);
  });

  it("decodes UTF-8, then falls back to Windows-1252", () => {
    expect(decodeCsv(new TextEncoder().encode("Quantité").buffer)).toBe("Quantité");
    expect(decodeCsv(new Uint8Array([0x51, 0x74, 0xe9]).buffer)).toBe("Qté");
  });
});

describe("detectMapping", () => {
  it("recognizes French headers", () => {
    const headers = ["Code article", "Produit", "Marque", "Catégorie", "Taille", "Couleur", "Quantité", "Emplacement", "Photo"];
    expect(detected(headers)).toEqual({
      variantSku: "Code article",
      name: "Produit",
      brand: "Marque",
      category: "Catégorie",
      size: "Taille",
      color: "Couleur",
      stockQuantity: "Quantité",
      locationCode: "Emplacement",
      imageUrl: "Photo",
    });
  });

  it("recognizes English headers whatever the case and separators", () => {
    const headers = ["PRODUCT-SKU", "product name", "Brand", "Dept.", "variantSku", "Size", "Colour", "stock_quantity", "Location Code", "imageUrl"];
    expect(detected(headers)).toEqual({
      sku: "PRODUCT-SKU",
      name: "product name",
      brand: "Brand",
      category: "Dept.",
      variantSku: "variantSku",
      size: "Size",
      color: "Colour",
      stockQuantity: "stock_quantity",
      locationCode: "Location Code",
      imageUrl: "imageUrl",
    });
  });

  it("recognizes a Shopify export", () => {
    const headers = ["Handle", "Title", "Vendor", "Variant SKU", "Variant Inventory Qty", "Variant Barcode", "Image Src"];
    expect(detected(headers)).toEqual({
      name: "Title",
      brand: "Vendor",
      variantSku: "Variant SKU",
      stockQuantity: "Variant Inventory Qty",
      imageUrl: "Image Src",
    });
  });

  it("recognizes a Lightspeed export, preferring brand and category over their synonyms", () => {
    const headers = ["System ID", "UPC", "Description", "Qty.", "Department", "Vendor", "Brand", "Category"];
    expect(detected(headers)).toEqual({
      variantSku: "UPC",
      name: "Description",
      stockQuantity: "Qty.",
      brand: "Brand",
      category: "Category",
    });
  });

  it("recognizes the Aptos format", () => {
    expect(
      detected(["Item Number", "Style", "Description", "Size", "Color", "On Hand Qty"]),
    ).toEqual({
      variantSku: "Item Number",
      sku: "Style",
      name: "Description",
      size: "Size",
      color: "Color",
      stockQuantity: "On Hand Qty",
    });
  });

  it.each(["variant_sku", "item_number", "upc", "barcode", "code_article", "code_barre"])(
    "maps sku to the product when %s exists",
    (column) => {
      expect(detected(["sku", column])).toEqual({ sku: "sku", variantSku: column });
    },
  );

  it("maps a lone sku to the variant, including next to a style", () => {
    expect(detected(["sku", "qty"])).toEqual({ variantSku: "sku", stockQuantity: "qty" });
    expect(detected(["style", "sku"])).toEqual({ variantSku: "sku", sku: "style" });
  });

  it("never uses a column twice", () => {
    const mapping = detectMapping(["sku", "qty", "name"]);
    const moved = assignColumn(mapping, "sku", 0);
    expect(moved).toMatchObject({ sku: 0, variantSku: null, stockQuantity: 1 });
    expect(missingRequiredFields(moved)).toEqual(["variantSku"]);
    expect(assignColumn(moved, "sku", null).sku).toBeNull();
  });
});

describe("buildImportItems", () => {
  it.each([
    ["12", 12],
    [" 0 ", 0],
    ["1 250", 1250],
    ["1\u202f250\u00a0000", 1250000],
    ["", NaN],
    ["12 34", NaN],
    ["-1", NaN],
    ["1.5", NaN],
    ["1,000", NaN],
    ["abc", NaN],
    ["9999999999", NaN],
  ])("reads the quantity %j as %d", (text, expected) => {
    expect(parseQuantity(text)).toBe(expected);
  });

  it("maps rows, omitting unmapped and empty fields", () => {
    const { headers, rows } = parseCsv(
      "Item Number,Style,Description,Size,Color,On Hand Qty,Bin,Notes\n V-1 , S-1,Tee,M,Noir,1 250,A-1,x\nV-2,,,,,0",
    );
    expect(buildImportItems(rows, detectMapping(headers))).toEqual({
      items: [
        {
          variantSku: "V-1",
          sku: "S-1",
          name: "Tee",
          size: "M",
          color: "Noir",
          stockQuantity: 1250,
          locationCode: "A-1",
        },
        { variantSku: "V-2", stockQuantity: 0 },
      ],
      issues: [],
    });
  });

  it("reports unusable rows with their data row number", () => {
    const { headers, rows } = parseCsv("sku,qty\nA,1\n\n,2\nC,many");
    const { items, issues } = buildImportItems(rows, detectMapping(headers));
    expect(items).toHaveLength(3);
    expect(issues).toEqual([
      { row: 2, variantSku: "", code: "MISSING_VARIANT_SKU", value: "" },
      { row: 3, variantSku: "C", code: "INVALID_STOCK_QUANTITY", value: "many" },
    ]);
  });
});

describe("template", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([",", ";"] as const)("parses back with the %s delimiter", (delimiter) => {
    const csv = parseCsv(csvTemplate(delimiter));
    expect(csv.delimiter).toBe(delimiter);
    const mapping = detectMapping(csv.headers);
    expect(CSV_FIELDS.filter((field) => mapping[field] === null)).toEqual(["imageUrl"]);
    const { items, issues } = buildImportItems(csv.rows, mapping);
    expect(issues).toEqual([]);
    expect(items[0]).toEqual({
      sku: "NK-AIR-MAX-90",
      name: "Air Max 90",
      brand: "Nike",
      category: "chaussures",
      variantSku: "NK-AIR-MAX-90-8-BLK",
      size: "8",
      color: "Noir",
      stockQuantity: 4,
      locationCode: "B-12",
    });
  });

  it("downloads a UTF-8 file with a BOM and releases its URL", async () => {
    const create = vi.fn<(blob: Blob) => string>(() => "blob:template");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    downloadCsvTemplate();
    expect(clicked).toHaveBeenCalledOnce();
    const bytes = new Uint8Array(await create.mock.calls[0]![0].arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:template");
    expect(document.querySelector("a")).toBeNull();
  });
});
