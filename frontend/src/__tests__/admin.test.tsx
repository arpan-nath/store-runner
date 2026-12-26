import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminView } from "@/components/admin/AdminView";
import { AppHeader } from "@/components/AppHeader";
import {
  createProduct,
  createStaff,
  createVariant,
  getMe,
  getProducts,
  getStaff,
  updateProduct,
  updateStaff,
  updateVariant,
} from "@/lib/api";
import type { Product, StaffMember } from "@/types/api";
import { apiError, makeProduct, makeStaff, makeVariant } from "./fixtures";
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
    createStaff: vi.fn(),
    updateStaff: vi.fn(),
    createProduct: vi.fn(),
    updateProduct: vi.fn(),
    createVariant: vi.fn(),
    updateVariant: vi.fn(),
    importInventory: vi.fn(),
  };
});

const SKU = "NK-AIR-MAX-90-8-BLK";
const LINA: StaffMember = {
  id: 5,
  storeId: 1,
  name: "Lina",
  role: "RUNNER",
  isActive: true,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};
const CAMILLE: StaffMember = { ...LINA, id: 1, name: "Camille", role: "MANAGER" };

const click = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole("button", { name }));
const form = async (name: string) => within(await screen.findByRole("form", { name }));

async function fill(scope: ReturnType<typeof within>, values: Record<string, string>) {
  for (const [label, value] of Object.entries(values)) {
    const input = scope.getByLabelText(new RegExp(`^${label}`));
    await userEvent.clear(input);
    if (value) await userEvent.type(input, value);
  }
}
const save = (scope: ReturnType<typeof within>) =>
  userEvent.click(scope.getByRole("button", { name: "Enregistrer" }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getStaff).mockResolvedValue({ storeId: 1, items: [CAMILLE, LINA] });
});

describe("staff tab", () => {
  it("lists the team with role and state", async () => {
    vi.mocked(getStaff).mockResolvedValue({
      storeId: 1,
      items: [CAMILLE, { ...LINA, isActive: false }],
    });
    await renderApp(<AdminView />);
    expect(screen.getByRole("tab", { name: "Équipe" })).toHaveAttribute("aria-selected", "true");
    const row = within(await screen.findByRole("listitem", { name: "Lina" }));
    expect(row.getByText("Runner")).toBeInTheDocument();
    expect(row.getByText("Inactif")).toBeInTheDocument();
    expect(row.getByRole("button", { name: "Activer Lina" })).toBeInTheDocument();
  });

  it("shows empty and failed lists", async () => {
    vi.mocked(getStaff).mockRejectedValueOnce(apiError(0, "NETWORK_ERROR"));
    vi.mocked(getStaff).mockResolvedValueOnce({ storeId: 1, items: [] });
    await renderApp(<AdminView />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger l'équipe");
    await click("Réessayer");
    expect(await screen.findByText("Aucun employé dans ce magasin.")).toBeInTheDocument();
  });

  it("validates, then creates a member and refreshes the list", async () => {
    vi.mocked(createStaff).mockResolvedValue({ ...LINA, id: 6, name: "Sam" });
    await renderApp(<AdminView />);
    await click("Ajouter un employé");
    const scope = await form("Ajouter un employé");
    await save(scope);
    expect(scope.getByRole("alert")).toHaveTextContent("Saisissez un nom.");
    await fill(scope, { Nom: "  Sam ", "Code PIN": "12a" });
    await save(scope);
    expect(scope.getByRole("alert")).toHaveTextContent("4 à 6 chiffres");
    expect(createStaff).not.toHaveBeenCalled();

    await fill(scope, { "Code PIN": "4321" });
    await userEvent.selectOptions(scope.getByLabelText("Rôle"), "RUNNER");
    await save(scope);
    expect(createStaff).toHaveBeenCalledExactlyOnceWith({
      name: "Sam",
      role: "RUNNER",
      pin: "4321",
    });
    expect(await screen.findByText("Sam ajouté à l'équipe")).toBeInTheDocument();
    expect(getStaff).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it.each([
    ["PIN_ALREADY_IN_USE", /PIN est déjà utilisé/, /PIN is already used/],
    ["STAFF_NAME_EXISTS", /porte déjà ce nom/, /with this name already exists/],
  ] as const)("explains a 409 %s and keeps the form", async (code, fr, en) => {
    vi.mocked(createStaff).mockRejectedValue(apiError(409, code));
    await renderApp(
      <>
        <AppHeader />
        <AdminView />
      </>,
    );
    await click("Ajouter un employé");
    const scope = await form("Ajouter un employé");
    await fill(scope, { Nom: "Lina", "Code PIN": "1111" });
    await save(scope);
    expect(await scope.findByRole("alert")).toHaveTextContent(fr);
    expect(scope.getByLabelText("Nom")).toHaveValue("Lina");
    await click("Switch to English");
    expect(screen.getByRole("alert")).toHaveTextContent(en);
  });

  it("changes the role, then resets the PIN, sending only what changed", async () => {
    vi.mocked(updateStaff).mockResolvedValue(LINA);
    await renderApp(<AdminView />);
    await click("Modifier Lina");
    let scope = await form("Modifier Lina");
    await userEvent.selectOptions(scope.getByLabelText("Rôle"), "ASSOCIATE");
    await save(scope);
    expect(updateStaff).toHaveBeenLastCalledWith(5, { role: "ASSOCIATE" });

    await waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
    await click("Modifier Lina");
    scope = await form("Modifier Lina");
    await fill(scope, { "Nouveau PIN": "123" });
    await save(scope);
    expect(scope.getByRole("alert")).toHaveTextContent("4 à 6 chiffres");
    await fill(scope, { "Nouveau PIN": "654321" });
    await save(scope);
    expect(updateStaff).toHaveBeenLastCalledWith(5, { pin: "654321" });
    expect(updateStaff).toHaveBeenCalledTimes(2);
    // Un autre employé que soi : le profil connecté n'est pas relu.
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it("deactivates and reactivates in one tap", async () => {
    vi.mocked(updateStaff).mockResolvedValue({ ...LINA, isActive: false });
    await renderApp(<AdminView />);
    await screen.findByRole("button", { name: "Désactiver Lina" });
    vi.mocked(getStaff).mockResolvedValue({ storeId: 1, items: [{ ...LINA, isActive: false }] });
    await click("Désactiver Lina");
    expect(updateStaff).toHaveBeenLastCalledWith(5, { isActive: false });
    await click("Activer Lina");
    expect(updateStaff).toHaveBeenLastCalledWith(5, { isActive: true });
  });

  it("explains a 409 LAST_MANAGER_REQUIRED on the row", async () => {
    vi.mocked(updateStaff).mockRejectedValue(apiError(409, "LAST_MANAGER_REQUIRED"));
    await renderApp(<AdminView />);
    await click("Désactiver Camille");
    const row = within(screen.getByRole("listitem", { name: "Camille" }));
    expect(await row.findByRole("alert")).toHaveTextContent("au moins un manager actif");
    expect(row.getByText("Actif")).toBeInTheDocument();
  });

  it("follows the manager's own changes", async () => {
    vi.mocked(updateStaff).mockResolvedValue(CAMILLE);
    await renderApp(
      <>
        <AppHeader />
        <AdminView />
      </>,
    );
    await click("Modifier Camille");
    const scope = await form("Modifier Camille");
    await fill(scope, { Nom: "Camille B." });
    vi.mocked(getMe).mockResolvedValue(makeStaff({ name: "Camille B." }));
    await save(scope);
    expect(
      await within(screen.getByRole("banner")).findByText("Camille B."),
    ).toBeInTheDocument();
  });
});

describe("catalog tab", () => {
  async function openCatalog(products: Product[] = [makeProduct({ storeId: 2 })]) {
    await renderApp(<AdminView />, {
      products,
      staff: makeStaff({ storeId: 2, storeCode: "LAV-01" }),
    });
    await userEvent.click(screen.getByRole("tab", { name: "Catalogue" }));
    vi.mocked(getProducts).mockClear();
  }
  const NEW_PRODUCT = {
    "Nom du produit": "Gazelle",
    "SKU du produit": "AD-GAZ",
    Marque: "Adidas",
    Catégorie: "chaussures",
  };
  const NEW_VARIANT = {
    "SKU de la variante": "V-1",
    Taille: "9",
    Couleur: "Vert",
    Quantité: "4",
  };

  it("lists the store's products and variants, and switches tabs with the arrows", async () => {
    await renderApp(<AdminView />, {
      products: [makeProduct({ storeId: 2 })],
      staff: makeStaff({ storeId: 2 }),
    });
    expect(getProducts).toHaveBeenCalledWith(2);
    await userEvent.click(screen.getByRole("tab", { name: "Équipe" }));
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Catalogue" })).toHaveFocus();
    const section = within(screen.getByRole("region", { name: "Air Max 90" }));
    expect(section.getAllByRole("listitem")).toHaveLength(4);
    expect(within(section.getByRole("listitem", { name: SKU })).getByText(/B-12/)).toHaveTextContent(
      "2 en stock",
    );
  });

  it("shows an empty catalogue", async () => {
    await openCatalog([]);
    expect(screen.getByText("Le catalogue est vide.")).toBeInTheDocument();
  });

  it("creates a product without variants", async () => {
    vi.mocked(createProduct).mockResolvedValue(makeProduct());
    await openCatalog();
    await click("Ajouter un produit");
    const scope = await form("Ajouter un produit");
    await save(scope);
    expect(scope.getByRole("alert")).toHaveTextContent("sont requis");
    await fill(scope, { ...NEW_PRODUCT, "URL de l'image": "gazelle.jpg" });
    await save(scope);
    expect(scope.getByRole("alert")).toHaveTextContent("http://");
    expect(createProduct).not.toHaveBeenCalled();
    await fill(scope, { "URL de l'image": "" });
    await save(scope);
    expect(createProduct).toHaveBeenCalledExactlyOnceWith({
      sku: "AD-GAZ",
      name: "Gazelle",
      brand: "Adidas",
      category: "chaussures",
    });
    expect(await screen.findByText("Produit Gazelle créé")).toBeInTheDocument();
    expect(getProducts).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("creates a product with an initial variant", async () => {
    vi.mocked(createProduct).mockResolvedValue(makeProduct());
    await openCatalog();
    await click("Ajouter un produit");
    const scope = await form("Ajouter un produit");
    await fill(scope, NEW_PRODUCT);
    await userEvent.click(scope.getByRole("button", { name: "Ajouter une variante" }));
    await userEvent.click(scope.getByRole("button", { name: "Ajouter une variante" }));
    await userEvent.click(scope.getByRole("button", { name: "Retirer la variante 2" }));
    const variant = within(scope.getByRole("group", { name: "Variante 1" }));
    await fill(variant, { ...NEW_VARIANT, Quantité: "-1" });
    await save(scope);
    expect(scope.getByRole("alert")).toHaveTextContent("entier positif ou nul");
    await fill(variant, { Quantité: "4", Emplacement: "A-01" });
    await save(scope);
    expect(createProduct).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        variants: [
          {
            variantSku: "V-1",
            size: "9",
            color: "Vert",
            stockQuantity: 4,
            isAvailable: true,
            locationCode: "A-01",
          },
        ],
      }),
    );
  });

  it("explains a 409 PRODUCT_SKU_EXISTS and keeps the form", async () => {
    vi.mocked(createProduct).mockRejectedValue(apiError(409, "PRODUCT_SKU_EXISTS"));
    await openCatalog();
    await click("Ajouter un produit");
    const scope = await form("Ajouter un produit");
    await fill(scope, NEW_PRODUCT);
    await save(scope);
    expect(await scope.findByRole("alert")).toHaveTextContent("SKU de produit existe déjà");
    expect(getProducts).not.toHaveBeenCalled();
  });

  it("edits a product, sending only what changed", async () => {
    vi.mocked(updateProduct).mockResolvedValue(makeProduct());
    await openCatalog();
    await click("Modifier Air Max 90");
    const scope = await form("Modifier Air Max 90");
    await fill(scope, { "Nom du produit": "Air Max 90 SE" });
    vi.mocked(getProducts).mockResolvedValue({
      storeId: 2,
      items: [makeProduct({ storeId: 2, name: "Air Max 90 SE" })],
    });
    await save(scope);
    expect(updateProduct).toHaveBeenCalledExactlyOnceWith(10, { name: "Air Max 90 SE" });
    expect(await screen.findByRole("region", { name: "Air Max 90 SE" })).toBeInTheDocument();
  });

  it("adds a variant", async () => {
    vi.mocked(createVariant).mockResolvedValue(makeVariant());
    await openCatalog();
    await click("Ajouter une variante à Air Max 90");
    const scope = await form("Ajouter une variante à Air Max 90");
    await fill(scope, NEW_VARIANT);
    await userEvent.click(scope.getByRole("checkbox", { name: "Disponible" }));
    await save(scope);
    expect(createVariant).toHaveBeenCalledExactlyOnceWith(10, {
      variantSku: "V-1",
      size: "9",
      color: "Vert",
      stockQuantity: 4,
      isAvailable: false,
    });
    expect(getProducts).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("edits a variant, keeping availability explicit when the quantity changes", async () => {
    vi.mocked(updateVariant).mockResolvedValue(makeVariant());
    await openCatalog();
    await click(`Modifier ${SKU}`);
    const scope = await form(`Modifier ${SKU}`);
    await fill(scope, { Quantité: "7", Emplacement: "" });
    await save(scope);
    expect(updateVariant).toHaveBeenCalledExactlyOnceWith(42, {
      stockQuantity: 7,
      isAvailable: true,
      locationCode: "",
    });
    expect(getProducts).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("explains a 409 VARIANT_CONFLICT when adding or editing", async () => {
    vi.mocked(createVariant).mockRejectedValue(apiError(409, "VARIANT_CONFLICT"));
    vi.mocked(updateVariant).mockRejectedValue(apiError(409, "VARIANT_CONFLICT"));
    await openCatalog();
    await click("Ajouter une variante à Air Max 90");
    let scope = await form("Ajouter une variante à Air Max 90");
    await fill(scope, NEW_VARIANT);
    await save(scope);
    expect(await scope.findByRole("alert")).toHaveTextContent("a déjà une variante");

    await click(`Modifier ${SKU}`);
    scope = await form(`Modifier ${SKU}`);
    await fill(scope, { Taille: "9" });
    await save(scope);
    expect(updateVariant).toHaveBeenCalledExactlyOnceWith(42, { size: "9" });
    expect(await scope.findByRole("alert")).toHaveTextContent("a déjà une variante");
  });
});
