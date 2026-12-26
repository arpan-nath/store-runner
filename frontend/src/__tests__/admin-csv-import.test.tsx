import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminView } from "@/components/admin/AdminView";
import { AppHeader } from "@/components/AppHeader";
import { getProducts, getStaff, importInventory } from "@/lib/api";
import type { InventoryImportItem, InventoryImportResponse } from "@/types/api";
import { apiError, makeProduct } from "./fixtures";
import { renderApp } from "./harness";

vi.mock("@/lib/ws");
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ApiClientError: actual.ApiClientError,
    isUnauthorized: actual.isUnauthorized,
    getMe: vi.fn(),
    getProducts: vi.fn(),
    getTickets: vi.fn(),
    getStaff: vi.fn(),
    importInventory: vi.fn(),
  };
});

const HEADER = "Item Number,Style,Description,Size,Color,On Hand Qty";
const APTOS = [
  HEADER,
  ...Array.from({ length: 12 }, (_, i) => `V-${i + 1},S-1,"Tee, col V",M,Noir,${i}`),
].join("\r\n");
const ITEMS: InventoryImportItem[] = Array.from({ length: 12 }, (_, i) => ({
  variantSku: `V-${i + 1}`,
  sku: "S-1",
  name: "Tee, col V",
  size: "M",
  color: "Noir",
  stockQuantity: i,
}));

const csvFile = (text: string, name = "aptos.csv") => new File([text], name, { type: "text/csv" });

function response(overrides: Partial<InventoryImportResponse> = {}): InventoryImportResponse {
  return {
    applied: false,
    dryRun: true,
    mode: "UPSERT",
    totalRows: 12,
    productsCreated: 1,
    variantsCreated: 7,
    variantsUpdated: 5,
    skipped: 0,
    errors: [],
    ...overrides,
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => userEvent.click(button(name));
const upload = (file: File) =>
  userEvent.upload(screen.getByLabelText("Choisir un fichier CSV"), file);
const select = (name: RegExp) => screen.getByRole<HTMLSelectElement>("combobox", { name });
const selected = (name: RegExp) => select(name).selectedOptions[0]?.textContent;
const counter = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

async function openWizard() {
  const view = await renderApp(
    <>
      <AppHeader />
      <AdminView />
    </>,
    { products: [makeProduct()] },
  );
  await userEvent.click(screen.getByRole("tab", { name: "Catalogue" }));
  await click("Importer CSV");
  vi.mocked(getProducts).mockClear();
  return view;
}

async function openStep3(text = APTOS) {
  const view = await openWizard();
  await upload(csvFile(text));
  await screen.findByText("aptos.csv");
  await click("Suivant");
  await click("Suivant");
  return view;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getStaff).mockResolvedValue({ storeId: 1, items: [] });
});

describe("CSV import wizard", () => {
  it("goes from the file to a simulated, then applied import", async () => {
    await openWizard();
    expect(button("Suivant")).toBeDisabled();
    await upload(csvFile(APTOS));
    expect(await screen.findByText("aptos.csv")).toBeInTheDocument();
    expect(counter("Lignes de données")).toBe("12");
    expect(counter("Séparateur")).toBe("Virgule (,)");

    await click("Suivant");
    expect(selected(/^SKU de la variante \(requis\)/)).toBe("Item Number");
    expect(selected(/^Quantité \(requis\)/)).toBe("On Hand Qty");
    expect(selected(/^SKU du produit/)).toBe("Style");
    expect(selected(/^Nom du produit/)).toBe("Description");
    expect(selected(/^Taille/)).toBe("Size");
    expect(selected(/^Couleur/)).toBe("Color");
    expect(selected(/^Marque/)).toBe("— non mappé —");
    expect(screen.getByRole("radio", { name: /UPSERT/ })).toBeChecked();

    await click("Suivant");
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(11);
    expect(rows[1]).toHaveTextContent("V-1");
    expect(rows[10]).toHaveTextContent("V-10");
    expect(screen.getByText("12 lignes au total")).toBeInTheDocument();

    vi.mocked(importInventory).mockResolvedValueOnce(response());
    await click("Simuler / Vérifier");
    expect(importInventory).toHaveBeenCalledExactlyOnceWith({
      mode: "UPSERT",
      dryRun: true,
      items: ITEMS,
    });
    expect(await screen.findByText(/^Simulation réussie/)).toBeInTheDocument();
    expect(counter("Lignes traitées")).toBe("12");
    expect(counter("Produits créés")).toBe("1");
    expect(counter("Variantes créées")).toBe("7");
    expect(counter("Variantes mises à jour")).toBe("5");
    expect(counter("Ignorées")).toBe("0");
    expect(getProducts).not.toHaveBeenCalled();

    vi.mocked(importInventory).mockResolvedValueOnce(response({ applied: true, dryRun: false }));
    vi.mocked(getProducts).mockResolvedValue({
      storeId: 1,
      items: [makeProduct({ name: "Tee importé" })],
    });
    await click("Importer maintenant");
    expect(importInventory).toHaveBeenLastCalledWith({ mode: "UPSERT", dryRun: false, items: ITEMS });
    expect(await screen.findByText("Import terminé")).toBeInTheDocument();
    expect(getProducts).toHaveBeenCalledExactlyOnceWith(1);
    expect(await screen.findByRole("region", { name: "Tee importé" })).toBeInTheDocument();
    expect(button("Importer maintenant")).toBeDisabled();

    await click("Recommencer");
    expect(screen.getByLabelText("Choisir un fichier CSV")).toBeInTheDocument();
    expect(screen.queryByText("aptos.csv")).not.toBeInTheDocument();
    await click("Fermer");
    expect(button("Importer CSV")).toBeInTheDocument();
  });

  it("lists server errors by row, and drops them when the mode changes", async () => {
    await openStep3();
    vi.mocked(importInventory).mockResolvedValue(
      response({
        skipped: 1,
        errors: [{ row: 3, variantSku: "V-3", code: "VARIANT_CONFLICT", message: "Doublon" }],
      }),
    );
    await click("Simuler / Vérifier");
    const errors = within(await screen.findByRole("list", { name: "Erreurs par ligne : 1" }));
    const row = errors.getByRole("listitem");
    expect(row).toHaveTextContent("Ligne 3 · V-3");
    expect(row).toHaveTextContent("VARIANT_CONFLICT Doublon");

    await click("Retour");
    await userEvent.click(screen.getByRole("radio", { name: /STOCK_ONLY/ }));
    await click("Suivant");
    expect(screen.queryByText("Erreurs par ligne : 1")).not.toBeInTheDocument();
    await click("Simuler / Vérifier");
    expect(importInventory).toHaveBeenLastCalledWith({
      mode: "STOCK_ONLY",
      dryRun: true,
      items: ITEMS,
    });
  });

  it("explains a rejected import without refreshing the catalogue", async () => {
    await openStep3();
    vi.mocked(importInventory).mockResolvedValue(
      response({
        dryRun: false,
        errors: [{ row: 1, variantSku: "V-1", code: "VALIDATION_ERROR", message: "Marque requise" }],
      }),
    );
    await click("Importer maintenant");
    expect(await screen.findByRole("alert")).toHaveTextContent("Import refusé");
    expect(screen.getByText(/Marque requise/)).toBeInTheDocument();
    expect(getProducts).not.toHaveBeenCalled();
    expect(button("Importer maintenant")).toBeEnabled();
  });

  it("requires the mandatory columns and lets the user pick them", async () => {
    await openWizard();
    await upload(csvFile("Ref;Total\nA;3"));
    await screen.findByText("Point-virgule (;)");
    await click("Suivant");
    expect(screen.getByRole("alert")).toHaveTextContent("SKU de la variante, Quantité");
    expect(button("Suivant")).toBeDisabled();
    await userEvent.selectOptions(select(/^SKU de la variante/), "Ref");
    await userEvent.selectOptions(select(/^Quantité/), "Total");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await click("Suivant");
    vi.mocked(importInventory).mockResolvedValue(response());
    await click("Simuler / Vérifier");
    expect(importInventory).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ items: [{ variantSku: "A", stockQuantity: 3 }] }),
    );
  });

  it("blocks sending while the file has unusable rows", async () => {
    await openStep3(`${HEADER}\n,S,Tee,M,Noir,1\nV-2,S,Tee,M,Noir,beaucoup`);
    const issues = within(screen.getByRole("list", { name: /^Problèmes à corriger/ }));
    const [first, second] = issues.getAllByRole("listitem");
    expect(first).toHaveTextContent("Ligne 1");
    expect(first).toHaveTextContent("SKU de la variante manquant");
    expect(second).toHaveTextContent("Ligne 2 · V-2");
    expect(second).toHaveTextContent("beaucoup");
    expect(button("Simuler / Vérifier")).toBeDisabled();
    expect(button("Importer maintenant")).toBeDisabled();
  });

  it("locks the wizard while sending, then shows API errors", async () => {
    await openStep3();
    let reject: (error: unknown) => void = () => {};
    vi.mocked(importInventory).mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    await click("Simuler / Vérifier");
    for (const name of ["Vérification…", "Importer maintenant", "Retour", "Fermer"]) {
      expect(button(name)).toBeDisabled();
    }
    reject(apiError(403, "FORBIDDEN"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Votre rôle ne permet pas");

    vi.mocked(importInventory).mockRejectedValueOnce(apiError(0, "NETWORK_ERROR"));
    await click("Importer maintenant");
    expect(await screen.findByText(/a peut-être été appliqué/)).toBeInTheDocument();
    expect(getProducts).toHaveBeenCalledOnce();
  });

  it("still refreshes the catalogue if the tab changes during the import", async () => {
    await openStep3();
    let resolve: (value: InventoryImportResponse) => void = () => {};
    vi.mocked(importInventory).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    await click("Importer maintenant");
    await userEvent.click(screen.getByRole("tab", { name: "Équipe" }));
    resolve(response({ applied: true, dryRun: false }));
    expect(await screen.findByText(/^Inventaire importé : 7/)).toBeInTheDocument();
    await waitFor(() => expect(getProducts).toHaveBeenCalledOnce());
  });

  it("accepts a dropped file and explains unusable ones", async () => {
    await openWizard();
    const drop = (file: File) =>
      fireEvent.drop(screen.getByTestId("csv-dropzone"), { dataTransfer: { files: [file] } });
    drop(csvFile(`sku,qty\n${"A,1\n".repeat(2001)}`));
    expect(await screen.findByText(/contient 2001 lignes ; la limite est de 2000/)).toHaveRole(
      "alert",
    );
    expect(button("Suivant")).toBeDisabled();
    drop(csvFile(""));
    expect(await screen.findByText("Ce fichier est vide.")).toBeInTheDocument();
    drop(new File(["x"], "stock.xlsx"));
    expect(await screen.findByText(/n'est pas un CSV/)).toBeInTheDocument();
    drop(csvFile(APTOS));
    expect(await screen.findByText("aptos.csv")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("downloads the template and follows the language", async () => {
    await openWizard();
    const create = vi.fn(() => "blob:template");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await click("Télécharger un modèle CSV");
    expect(create).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:template");

    await click("Switch to English");
    expect(button("Download CSV template")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Inventory CSV import" })).toBeInTheDocument();
  });
});
