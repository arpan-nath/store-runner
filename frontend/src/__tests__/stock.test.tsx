import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StockView } from "@/components/StockView";
import { patchVariantStock } from "@/lib/api";
import { makeProduct, makeVariant } from "./fixtures";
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
    patchVariantStock: vi.fn(),
  };
});

const catalogue = { products: [makeProduct()] };
const sku = "NK-AIR-MAX-90-8-BLK";

const variantRow = async () => {
  const row = (await screen.findByText(sku)).closest("li");
  if (!row) throw new Error("variant row missing");
  return within(row);
};

beforeEach(() => {
  vi.mocked(patchVariantStock).mockReset();
});

describe("StockView", () => {
  it("shows each variant with its quantity and requestable state", async () => {
    await renderApp(<StockView />, catalogue);
    expect(await screen.findByRole("heading", { name: "Stock rapide" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Air Max 90" })).toBeInTheDocument();
    const row = await variantRow();
    expect(row.getByText("Taille 8, Noir")).toBeInTheDocument();
    expect(row.getByLabelText("Quantité")).toHaveTextContent("2");
    expect(row.getByText("Demandable")).toBeInTheDocument();
    expect(row.getByRole("button", { name: `Retirer 1 : ${sku}` })).toBeEnabled();
  });

  it("increments stock with a single PATCH", async () => {
    vi.mocked(patchVariantStock).mockResolvedValue(makeVariant({ stockQuantity: 3 }));
    await renderApp(<StockView />, catalogue);
    const row = await variantRow();
    await userEvent.click(row.getByRole("button", { name: `Ajouter 1 : ${sku}` }));
    expect(patchVariantStock).toHaveBeenCalledExactlyOnceWith(42, { stockQuantity: 3 });
    await waitFor(() => expect(row.getByLabelText("Quantité")).toHaveTextContent("3"));
  });

  it("disables decrement at zero and can mark a variant unavailable", async () => {
    vi.mocked(patchVariantStock).mockResolvedValue(
      makeVariant({ isAvailable: false, updatedAt: "2026-12-26T02:15:00.000Z" }),
    );
    await renderApp(<StockView />, {
      products: [
        makeProduct({
          variants: [makeVariant({ stockQuantity: 0, isAvailable: true })],
        }),
      ],
    });
    expect(await screen.findByRole("button", { name: `Retirer 1 : ${sku}` })).toBeDisabled();
    await userEvent.click(screen.getByRole("switch", { name: `Disponibilité : ${sku}` }));
    expect(patchVariantStock).toHaveBeenCalledExactlyOnceWith(42, { isAvailable: false });
    expect(await screen.findByText("Bloquée")).toBeInTheDocument();
  });
});
