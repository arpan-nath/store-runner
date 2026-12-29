import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RunnerView } from "@/components/RunnerView";
import {
  completeTicket,
  getProductAlternatives,
  getTickets,
  markTicketFound,
  markTicketOutOfStock,
  proposeTicketAlternative,
} from "@/lib/api";
import { playChime } from "@/lib/sound";
import type { Ticket } from "@/types/api";
import { ALTERNATIVE, makeProduct, makeProposal, makeTicket, makeVariant } from "./fixtures";
import { renderApp } from "./harness";

vi.mock("@/lib/ws");
vi.mock("@/lib/sound", () => ({
  isAudioUnlocked: () => true,
  unlockAudio: () => Promise.resolve(true),
  playChime: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ApiClientError: actual.ApiClientError,
    isUnauthorized: actual.isUnauthorized,
    getMe: vi.fn(),
    getProducts: vi.fn(),
    getTickets: vi.fn(),
    getProductAlternatives: vi.fn(),
    markTicketFound: vi.fn(),
    markTicketOutOfStock: vi.fn(),
    proposeTicketAlternative: vi.fn(),
    completeTicket: vi.fn(),
  };
});

const LATER = "2026-12-26T02:15:00.000Z";
const pending = { products: [makeProduct()], tickets: [makeTicket()] };
const button = (name: string) => screen.findByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PENDING ticket", () => {
  it("marks the item as found", async () => {
    vi.mocked(markTicketFound).mockResolvedValue(
      makeTicket({ status: "FOUND", updatedAt: LATER }),
    );
    await renderApp(<RunnerView />, pending);
    await userEvent.click(await button("J'ai l'item"));
    expect(markTicketFound).toHaveBeenCalledExactlyOnceWith(100, "Camille");
    expect(await button("Livré")).toBeInTheDocument();
  });

  it("reports out of stock and removes the ticket from the queue", async () => {
    vi.mocked(markTicketOutOfStock).mockResolvedValue({
      ticket: makeTicket({ status: "OUT_OF_STOCK", updatedAt: LATER, requestedVariant: undefined }),
      variant: makeVariant({ stockQuantity: 0, isAvailable: false, updatedAt: LATER }),
    });
    await renderApp(<RunnerView />, pending);
    await userEvent.click(await button("Je n'ai pas l'item"));
    expect(markTicketOutOfStock).toHaveBeenCalledExactlyOnceWith(100, "Camille");
    expect(await screen.findByText("Aucune demande en attente")).toBeInTheDocument();
  });

  it("loads alternatives in the drawer and proposes one in a single tap", async () => {
    vi.mocked(getProductAlternatives).mockResolvedValue({
      productId: 10,
      excludeVariantId: 42,
      items: [ALTERNATIVE],
    });
    vi.mocked(proposeTicketAlternative).mockResolvedValue(makeProposal({ updatedAt: LATER }));
    await renderApp(<RunnerView />, pending);
    await userEvent.click(await button("Proposer une alternative"));

    const dialog = await screen.findByRole("dialog");
    expect(getProductAlternatives).toHaveBeenCalledWith(10, 42);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Proposer taille 7.5, Noir" }),
    );
    expect(proposeTicketAlternative).toHaveBeenCalledExactlyOnceWith(100, "Camille", 43);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("En attente de réponse de l'associé…")).toBeInTheDocument();
  });

  it("removes an alternative that sells out while the drawer is open", async () => {
    vi.mocked(getProductAlternatives).mockResolvedValue({
      productId: 10,
      excludeVariantId: 42,
      items: [ALTERNATIVE],
    });
    const { socket } = await renderApp(<RunnerView />, pending);
    await userEvent.click(await button("Proposer une alternative"));
    await button("Proposer taille 7.5, Noir");
    act(() =>
      socket.onInventory({ ...ALTERNATIVE, stockQuantity: 0, isAvailable: false, updatedAt: LATER }),
    );
    expect(await screen.findByText(/Aucune autre taille ou couleur/)).toBeInTheDocument();
  });
});

describe("other statuses", () => {
  it("delivers a FOUND ticket", async () => {
    vi.mocked(completeTicket).mockResolvedValue(
      makeTicket({ status: "COMPLETED", updatedAt: LATER }),
    );
    await renderApp(<RunnerView />, { ...pending, tickets: [makeTicket({ status: "FOUND" })] });
    expect(screen.queryByRole("button", { name: "J'ai l'item" })).not.toBeInTheDocument();
    await userEvent.click(await button("Livré"));
    expect(completeTicket).toHaveBeenCalledExactlyOnceWith(100, "Camille");
    expect(await screen.findByText("Aucune demande en attente")).toBeInTheDocument();
  });

  it("shows the accepted alternative's location, with no new proposal possible", async () => {
    await renderApp(<RunnerView />, {
      ...pending,
      tickets: [makeProposal({ status: "ALTERNATIVE_ACCEPTED" })],
    });
    expect(await screen.findByText("C-03")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "J'ai l'item" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Je n'ai pas l'item" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Proposer une alternative" }),
    ).not.toBeInTheDocument();
  });

  it("offers no action while waiting for the associate", async () => {
    await renderApp(<RunnerView />, { ...pending, tickets: [makeProposal()] });
    const card = await screen.findByRole("article", { name: "#017" });
    expect(within(card).queryAllByRole("button")).toHaveLength(0);
  });

  it("marks the requested item as found after a declined alternative", async () => {
    vi.mocked(markTicketFound).mockResolvedValue(
      makeProposal({ status: "FOUND", updatedAt: LATER }),
    );
    await renderApp(<RunnerView />, {
      ...pending,
      tickets: [makeProposal({ status: "ALTERNATIVE_DECLINED" })],
    });
    const card = await screen.findByRole("article", { name: "#017" });
    expect(within(card).getByText("Taille 8, Noir")).toBeInTheDocument();
    expect(within(card).getByText("Alternative refusée (7.5, Noir)")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Proposer une alternative" })).toBeEnabled();
    await userEvent.click(within(card).getByRole("button", { name: "J'ai l'item" }));
    expect(markTicketFound).toHaveBeenCalledExactlyOnceWith(100, "Camille");
    expect(await button("Livré")).toBeInTheDocument();
  });
});

describe("queue", () => {
  it("shows oldest first and alerts once on TICKET_CREATED", async () => {
    const { socket } = await renderApp(<RunnerView />, pending);
    await screen.findByRole("article", { name: "#017" });
    const created = makeTicket({
      id: 101,
      ticketNumber: 18,
      createdAt: "2026-12-26T02:11:00.000Z",
    });
    act(() => socket.onTicket("TICKET_CREATED", created));
    act(() => socket.onTicket("TICKET_CREATED", created));

    expect(playChime).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Nouvelle demande #018");
    expect(screen.getAllByRole("article").map((el) => el.getAttribute("aria-label"))).toEqual([
      "#017",
      "#018",
    ]);
  });

  it("keeps a single alert when the drawer opens on the ticket just announced", async () => {
    vi.mocked(getProductAlternatives).mockResolvedValue({
      productId: 10,
      excludeVariantId: 42,
      items: [ALTERNATIVE],
    });
    const { socket } = await renderApp(<RunnerView />, { products: [makeProduct()] });
    await screen.findByText("Aucune demande en attente");
    act(() => socket.onTicket("TICKET_CREATED", makeTicket()));
    await userEvent.click(await button("Proposer une alternative"));
    await userEvent.click(await button("Fermer"));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});

describe("new request banner", () => {
  const banner = () => screen.queryByRole("alert");
  const list = (tickets: Ticket[]) =>
    vi.mocked(getTickets).mockResolvedValue({ storeId: 1, status: "ACTIVE", items: tickets });

  it.each(["CANCELLED", "FOUND", "ALTERNATIVE_PROPOSED", "OUT_OF_STOCK"] as const)(
    "disappears as soon as the ticket is %s",
    async (status) => {
      const { socket } = await renderApp(<RunnerView />, { products: [makeProduct()] });
      act(() => socket.onTicket("TICKET_CREATED", makeTicket()));
      expect(banner()).toHaveTextContent("Nouvelle demande #017");
      act(() => socket.onTicket("TICKET_UPDATED", makeTicket({ status, updatedAt: LATER })));
      expect(banner()).not.toBeInTheDocument();
    },
  );

  it("disappears when this runner takes the ticket", async () => {
    vi.mocked(markTicketFound).mockResolvedValue(
      makeTicket({ status: "FOUND", updatedAt: LATER }),
    );
    const { socket } = await renderApp(<RunnerView />, { products: [makeProduct()] });
    act(() => socket.onTicket("TICKET_CREATED", makeTicket()));
    expect(banner()).toBeInTheDocument();
    await userEvent.click(await button("J'ai l'item"));
    expect(await button("Livré")).toBeInTheDocument();
    expect(banner()).not.toBeInTheDocument();
  });

  it("shows a ticket found by a resync, then disappears when the next one no longer has it", async () => {
    const { socket } = await renderApp(<RunnerView />, { products: [makeProduct()] });
    expect(banner()).not.toBeInTheDocument();
    list([makeTicket()]);
    await act(async () => socket.onConnected());
    expect(banner()).toHaveTextContent("Nouvelle demande #017");
    expect(playChime).toHaveBeenCalledTimes(1);

    list([]);
    await act(async () => socket.onConnected());
    expect(banner()).not.toBeInTheDocument();
  });

  it("stays for a ticket created while an older resync is in flight", async () => {
    const { socket } = await renderApp(<RunnerView />, { products: [makeProduct()] });
    let answer: () => void = () => undefined;
    vi.mocked(getTickets).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ storeId: 1, status: "ACTIVE", items: [] });
      }),
    );
    act(() => socket.onConnected());
    act(() => socket.onTicket("TICKET_CREATED", makeTicket()));
    expect(banner()).toBeInTheDocument();
    await act(async () => answer());
    expect(banner()).toHaveTextContent("Nouvelle demande #017");
  });
});
