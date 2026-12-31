import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FloorView } from "@/components/FloorView";
import {
  ApiClientError,
  cancelByClientRequest,
  cancelTicket,
  createTicket,
  getProducts,
  getTickets,
  respondToAlternative,
} from "@/lib/api";
import { makeProduct, makeProposal, makeTicket, makeVariant } from "./fixtures";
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
    getHealth: () => Promise.reject(new TypeError("Failed to fetch")),
    cancelTicket: vi.fn(),
    cancelByClientRequest: vi.fn(),
    respondToAlternative: vi.fn(),
  };
});

const catalogue = { products: [makeProduct()] };

beforeEach(() => {
  vi.mocked(createTicket).mockReset();
  vi.mocked(cancelTicket).mockReset();
  vi.mocked(cancelByClientRequest).mockReset();
  vi.mocked(respondToAlternative).mockReset();
});

describe("stock guard", () => {
  it.each([
    ["stockQuantity = 0", /taille 9, Noir : rupture/],
    ["isAvailable = false", /taille 10, Noir : rupture/],
  ])("disables a variant with %s and never creates a ticket", async (_case, name) => {
    await renderApp(<FloorView />, catalogue);
    const button = await screen.findByRole("button", { name });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Rupture");
    await userEvent.click(button);
    expect(createTicket).not.toHaveBeenCalled();
  });

  it("disables a variant as soon as INVENTORY_UPDATED arrives", async () => {
    const { socket } = await renderApp(<FloorView />, catalogue);
    await screen.findByRole("button", { name: /Demander .* taille 8,/ });
    act(() =>
      socket.onInventory(
        makeVariant({
          stockQuantity: 0,
          isAvailable: false,
          updatedAt: "2026-12-26T03:00:00.000Z",
        }),
      ),
    );
    expect(screen.getByRole("button", { name: /taille 8, Noir : rupture/ })).toBeDisabled();
  });
});

describe("ticket creation", () => {
  it("creates one ticket per tap, even on a double tap", async () => {
    vi.mocked(createTicket).mockResolvedValue(makeTicket());
    await renderApp(<FloorView />, catalogue);
    await userEvent.dblClick(await screen.findByRole("button", { name: /Demander .* taille 8,/ }));

    await waitFor(() => expect(createTicket).toHaveBeenCalledTimes(1));
    expect(createTicket).toHaveBeenCalledWith({
      storeId: 1,
      requestedVariantId: 42,
      associateName: "Camille",
      zoneLabel: "Femme",
      clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(await screen.findByText("Demande #017 envoyée au runner")).toBeInTheDocument();
    expect(screen.getByText("En attente")).toBeInTheDocument();
  });

  it("explains a 409 VARIANT_OUT_OF_STOCK and refreshes the inventory", async () => {
    vi.mocked(createTicket).mockRejectedValue(
      new ApiClientError(409, {
        code: "VARIANT_OUT_OF_STOCK",
        message: "La variante 42 n'est pas en stock.",
        timestamp: "2026-12-26T02:20:00.000Z",
      }),
    );
    await renderApp(<FloorView />, catalogue);
    const button = await screen.findByRole("button", { name: /Demander .* taille 8,/ });
    const product = makeProduct();
    vi.mocked(getProducts).mockResolvedValue({
      storeId: 1,
      items: [
        {
          ...product,
          variants: [makeVariant({ stockQuantity: 0, isAvailable: false })],
        },
      ],
    });
    await userEvent.click(button);

    // Le toast et la demande en échec donnent la même raison.
    await waitFor(() =>
      expect(screen.getAllByText(/vient de passer en rupture/)).toHaveLength(2),
    );
    expect(
      await screen.findByRole("button", { name: /taille 8, Noir : rupture/ }),
    ).toBeDisabled();
  });
});

describe("alternative proposed", () => {
  it.each([
    ["Accepter", true, "ALTERNATIVE_ACCEPTED"],
    ["Refuser", false, "ALTERNATIVE_DECLINED"],
  ] as const)("%s answers in one tap", async (label, accepted, status) => {
    vi.mocked(respondToAlternative).mockResolvedValue(
      makeProposal({ status, updatedAt: "2026-12-26T02:15:00.000Z" }),
    );
    await renderApp(<FloorView />, { ...catalogue, tickets: [makeProposal()] });
    const banner = await screen.findByRole("alert", { name: /Alternative proposée #017/ });
    expect(banner).toHaveTextContent("Taille 7.5, Noir");
    expect(banner).toHaveTextContent("C-03");

    await userEvent.click(screen.getByRole("button", { name: label }));
    expect(respondToAlternative).toHaveBeenCalledExactlyOnceWith(100, accepted);
    await waitFor(() => expect(banner).not.toBeInTheDocument());
  });

  it("does not show another associate's proposal", async () => {
    await renderApp(<FloorView />, {
      ...catalogue,
      tickets: [makeProposal({ associateName: "Lina" })],
    });
    await screen.findByRole("button", { name: /Demander .* taille 8,/ });
    expect(screen.queryByRole("button", { name: "Accepter" })).not.toBeInTheDocument();
  });

  it("tells the associate when the runner reports the item missing", async () => {
    const { socket } = await renderApp(<FloorView />, { ...catalogue, tickets: [makeTicket()] });
    await screen.findByText("#017");
    act(() =>
      socket.onTicket(
        "TICKET_UPDATED",
        makeTicket({ status: "OUT_OF_STOCK", updatedAt: "2026-12-26T02:15:00.000Z" }),
      ),
    );
    expect(await screen.findByText(/#017 : article introuvable/)).toBeInTheDocument();
    expect(screen.getByText(/Air Max 90, 8, Noir/)).toBeInTheDocument();
    expect(screen.queryByText("#017")).not.toBeInTheDocument();
  });

  it("names the accepted alternative when that variant goes out of stock", async () => {
    const { socket } = await renderApp(<FloorView />, {
      ...catalogue,
      tickets: [makeProposal({ status: "ALTERNATIVE_ACCEPTED" })],
    });
    await screen.findByText("#017");
    act(() =>
      socket.onTicket(
        "TICKET_UPDATED",
        makeProposal({
          status: "OUT_OF_STOCK",
          updatedAt: "2026-12-26T02:15:00.000Z",
        }),
      ),
    );
    expect(
      await screen.findByText("#017 : article introuvable en réserve (Air Max 90, 7.5, Noir)"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Air Max 90, 8, Noir/)).not.toBeInTheDocument();
  });
});

describe("one-tap cancel", () => {
  const LATER = "2026-12-26T02:15:00.000Z";
  const cancelButton = { name: "Annuler la demande #017" };

  it("cancels a PENDING ticket by its request key", async () => {
    const key = "3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318";
    const ticket = makeTicket({ clientRequestId: key });
    vi.mocked(cancelByClientRequest).mockResolvedValue({
      clientRequestId: key,
      outcome: "CANCELLED",
      ticket: { ...ticket, status: "CANCELLED", updatedAt: LATER, resolvedAt: LATER },
    });
    await renderApp(<FloorView />, { ...catalogue, tickets: [ticket] });
    await userEvent.dblClick(await screen.findByRole("button", cancelButton));

    expect(await screen.findByText("Demande #017 annulée")).toBeInTheDocument();
    expect(cancelByClientRequest).toHaveBeenCalledExactlyOnceWith(key);
    expect(cancelTicket).not.toHaveBeenCalled();
    expect(createTicket).not.toHaveBeenCalled();
    expect(screen.queryByText("#017")).not.toBeInTheDocument();
  });

  it("cancels a PENDING ticket without a key by its id, and removes it from the queue", async () => {
    vi.mocked(cancelTicket).mockResolvedValue(
      makeTicket({ status: "CANCELLED", updatedAt: LATER, resolvedAt: LATER }),
    );
    await renderApp(<FloorView />, { ...catalogue, tickets: [makeTicket()] });
    await userEvent.click(await screen.findByRole("button", cancelButton));

    expect(cancelTicket).toHaveBeenCalledExactlyOnceWith(100, "Camille");
    expect(await screen.findByText("Demande #017 annulée")).toBeInTheDocument();
    expect(screen.queryByText("#017")).not.toBeInTheDocument();
  });

  it.each(["TICKET_CONFLICT", "INVALID_TICKET_TRANSITION", "TICKET_ALREADY_RESOLVED"] as const)(
    "explains a 409 %s and shows the refreshed status",
    async (code) => {
      vi.mocked(cancelTicket).mockRejectedValue(
        new ApiClientError(409, { code, message: "conflict", timestamp: LATER }),
      );
      await renderApp(<FloorView />, { ...catalogue, tickets: [makeTicket()] });
      const button = await screen.findByRole("button", cancelButton);
      vi.mocked(getTickets).mockClear();
      vi.mocked(getTickets).mockResolvedValue({
        storeId: 1,
        status: "ACTIVE",
        items: [makeTicket({ status: "FOUND", runnerName: "Alex", updatedAt: LATER })],
      });
      await userEvent.click(button);

      expect(await screen.findByText("Le runner a déjà pris ce ticket.")).toBeInTheDocument();
      expect(getTickets).toHaveBeenCalledWith(1, "ACTIVE");
      expect(await screen.findByText("Trouvé")).toBeInTheDocument();
      expect(screen.queryByRole("button", cancelButton)).not.toBeInTheDocument();
    },
  );

  it("keeps the generic message for other failures", async () => {
    vi.mocked(cancelTicket).mockRejectedValue(new Error("boom"));
    await renderApp(<FloorView />, { ...catalogue, tickets: [makeTicket()] });
    await userEvent.click(await screen.findByRole("button", cancelButton));
    expect(await screen.findByText("Erreur du serveur. Réessayez.")).toBeInTheDocument();
    expect(screen.getByText("#017")).toBeInTheDocument();
  });

  it("offers no cancel on a FOUND ticket or on another associate's ticket", async () => {
    await renderApp(<FloorView />, {
      ...catalogue,
      tickets: [
        makeTicket({ status: "FOUND" }),
        makeTicket({ id: 101, ticketNumber: 18, associateName: "Lina" }),
      ],
    });
    await screen.findByText("#017");
    await userEvent.click(screen.getByRole("button", { name: "Tout le magasin" }));
    expect(screen.getByText("#018")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Annuler la demande/ })).not.toBeInTheDocument();
  });
});
