import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloorView } from "@/components/FloorView";
import { ApiClientError, createTicket, lookupProductByCode } from "@/lib/api";
import { makeProduct, makeTicket, makeVariant } from "./fixtures";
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
    createTicket: vi.fn(),
    lookupProductByCode: vi.fn(),
  };
});

const SKU = "NK-AIR-MAX-90-8-BLK";
const catalogue = { products: [makeProduct()] };

beforeEach(() => {
  vi.mocked(createTicket).mockReset();
  vi.mocked(lookupProductByCode).mockReset();
});

async function openScanner() {
  await userEvent.click(await screen.findByRole("button", { name: "Scanner" }));
  return screen.findByRole("dialog", { name: "Scanner un article" });
}

async function lookUp(code: string) {
  await openScanner();
  await userEvent.type(screen.getByLabelText("Code-barres ou SKU"), `${code}{Enter}`);
}

const scanned = async () => within(await screen.findByRole("region", { name: "Article scanné" }));

describe("manual code entry", () => {
  it("focuses the input when the camera cannot scan", async () => {
    await renderApp(<FloorView />, catalogue);
    await openScanner();
    expect(await screen.findByText(/n'est pas disponible sur cet appareil/)).toBeInTheDocument();
    expect(screen.getByLabelText("Code-barres ou SKU")).toHaveFocus();
  });

  it("highlights the matched variant, which can then be requested in one tap", async () => {
    vi.mocked(lookupProductByCode).mockResolvedValue({
      product: makeProduct(),
      matchedVariantId: 42,
    });
    vi.mocked(createTicket).mockResolvedValue(makeTicket());
    await renderApp(<FloorView />, catalogue);
    // Une recherche en cours masque l'article : le scan doit la remplacer.
    await userEvent.type(await screen.findByRole("searchbox"), "zzz");
    await screen.findByText("Aucun article ne correspond.");
    await lookUp(SKU);

    expect(lookupProductByCode).toHaveBeenCalledExactlyOnceWith(1, SKU);
    const section = await scanned();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    const match = section.getByRole("button", { current: true });
    expect(match).toHaveAccessibleName("Demander Air Max 90, taille 8, Noir");
    // Aucune demande sans geste de l'associé, même si la douchette renvoie Entrée.
    expect(match).not.toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(createTicket).not.toHaveBeenCalled();

    await userEvent.click(match);
    await waitFor(() =>
      expect(createTicket).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ requestedVariantId: 42 }),
      ),
    );
  });

  it.each([
    ["stockQuantity = 0", 44, "9"],
    ["isAvailable = false", 45, "10"],
  ])("blocks a matched variant with %s", async (_case, matchedVariantId, size) => {
    vi.mocked(lookupProductByCode).mockResolvedValue({ product: makeProduct(), matchedVariantId });
    await renderApp(<FloorView />, catalogue);
    await lookUp("123");
    const section = await scanned();
    expect(section.getByRole("alert")).toHaveTextContent(`Taille ${size}, Noir : rupture`);
    const match = section.getByRole("button", { current: true });
    expect(match).toBeDisabled();
    await userEvent.click(match);
    expect(createTicket).not.toHaveBeenCalled();
  });

  it("shows a product missing from the local list and keeps its stock live", async () => {
    const variant = makeVariant({ id: 90, productId: 20 });
    vi.mocked(lookupProductByCode).mockResolvedValue({
      product: makeProduct({ id: 20, name: "Gazelle", variants: [variant] }),
      matchedVariantId: 90,
    });
    const { socket } = await renderApp(<FloorView />, catalogue);
    await lookUp("456");
    const section = await scanned();
    expect(section.getByRole("button", { current: true })).toBeEnabled();

    await act(async () => socket.onConnected());
    act(() =>
      socket.onInventory({ ...variant, stockQuantity: 0, updatedAt: "2026-12-26T03:00:00.000Z" }),
    );
    expect(section.getByRole("button", { current: true })).toBeDisabled();
  });

  it("says when the item does not exist and lets the associate try again", async () => {
    vi.mocked(lookupProductByCode).mockRejectedValue(
      new ApiClientError(404, { code: "PRODUCT_NOT_FOUND", message: "?", timestamp: "t" }),
    );
    await renderApp(<FloorView />, catalogue);
    await lookUp("000");
    expect(await screen.findByText("Article introuvable")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Article scanné" })).not.toBeInTheDocument();
  });

  it("ignores a result that arrives after the scanner was closed", async () => {
    let deliver: (value: Awaited<ReturnType<typeof lookupProductByCode>>) => void = () => undefined;
    vi.mocked(lookupProductByCode).mockReturnValue(
      new Promise((resolve) => {
        deliver = resolve;
      }),
    );
    await renderApp(<FloorView />, catalogue);
    await lookUp(SKU);
    await userEvent.keyboard("{Escape}");
    await act(async () => deliver({ product: makeProduct(), matchedVariantId: 42 }));
    expect(screen.queryByRole("region", { name: "Article scanné" })).not.toBeInTheDocument();
  });
});

describe("camera", () => {
  const stopTrack = vi.fn();
  const detect = vi.fn<() => Promise<{ rawValue: string }[]>>();
  const getUserMedia = vi.fn<() => Promise<{ getTracks: () => { stop: () => void }[] }>>();

  beforeEach(() => {
    stopTrack.mockReset();
    detect.mockReset().mockResolvedValue([]);
    getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        static getSupportedFormats = () => Promise.resolve(["ean_13"]);
        detect = detect;
      },
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "mediaDevices");
  });

  it("looks up the detected code and releases the camera", async () => {
    detect.mockResolvedValue([{ rawValue: "0885176312345" }]);
    vi.mocked(lookupProductByCode).mockResolvedValue({
      product: makeProduct(),
      matchedVariantId: 42,
    });
    await renderApp(<FloorView />, catalogue);
    await userEvent.click(await screen.findByRole("button", { name: "Scanner" }));
    await scanned();
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      video: { facingMode: "environment" },
    });
    expect(lookupProductByCode).toHaveBeenCalledExactlyOnceWith(1, "0885176312345");
    expect(stopTrack).toHaveBeenCalled();
  });

  it("releases the camera when the scanner is closed", async () => {
    await renderApp(<FloorView />, catalogue);
    await openScanner();
    await screen.findByText(/Visez le code-barres/);
    expect(stopTrack).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it("releases a camera granted after the scanner was closed", async () => {
    let grant: () => void = () => undefined;
    getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        grant = () => resolve({ getTracks: () => [{ stop: stopTrack }] });
      }),
    );
    await renderApp(<FloorView />, catalogue);
    await openScanner();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    await userEvent.keyboard("{Escape}");
    await act(async () => grant());
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["NotAllowedError", /Accès à la caméra refusé/],
    ["NotFoundError", /Aucune caméra utilisable/],
  ])("falls back to manual entry on %s", async (name, message) => {
    getUserMedia.mockRejectedValue(new DOMException("x", name));
    await renderApp(<FloorView />, catalogue);
    await openScanner();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText("Code-barres ou SKU")).toHaveFocus();
  });
});
