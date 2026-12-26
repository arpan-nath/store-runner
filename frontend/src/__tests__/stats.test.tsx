import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StatsView } from "@/components/StatsView";
import { getDailyStats } from "@/lib/api";
import type { DailyStatsResponse } from "@/types/api";
import { makeTicket } from "./fixtures";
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
    getDailyStats: vi.fn(),
  };
});

function makeStats(overrides: Partial<DailyStatsResponse> = {}): DailyStatsResponse {
  return {
    storeId: 1,
    date: "2026-12-26",
    totalTickets: 24,
    activeTickets: 3,
    foundCount: 11,
    completedCount: 9,
    outOfStockCount: 6,
    alternativeProposedCount: 5,
    alternativeAcceptedCount: 4,
    cancelledCount: 2,
    avgResponseSeconds: 72,
    outOfStockRate: 0.25,
    topOutOfStockVariants: [
      {
        variantId: 42,
        productName: "Air Max 90",
        size: "8",
        color: "Noir",
        variantSku: "NK-AIR-MAX-90-8-BLK",
        count: 7,
      },
    ],
    ...overrides,
  };
}

const EMPTY = makeStats({
  totalTickets: 0,
  activeTickets: 0,
  foundCount: 0,
  completedCount: 0,
  outOfStockCount: 0,
  alternativeProposedCount: 0,
  alternativeAcceptedCount: 0,
  cancelledCount: 0,
  avgResponseSeconds: null,
  outOfStockRate: 0,
  topOutOfStockVariants: [],
});

/** Valeur affichée sous un libellé. */
const valueOf = async (label: string) =>
  (await screen.findByText(label, { selector: "dt" })).nextElementSibling;

beforeEach(() => {
  vi.mocked(getDailyStats).mockReset().mockResolvedValue(makeStats());
});

describe("/stats", () => {
  it("renders the KPIs and the most out-of-stock variants", async () => {
    await renderApp(<StatsView />);
    for (const [label, value] of [
      ["Demandes", "24"],
      ["En cours", "3"],
      ["Réponse moyenne", "1m 12s"],
      ["Taux de rupture", "25%"],
      ["Trouvés", "11"],
      ["Livrés", "9"],
      ["Ruptures", "6"],
      ["Alternatives proposées", "5"],
      ["Alternatives acceptées", "4"],
      ["Annulés", "2"],
    ] as const) {
      expect(await valueOf(label)).toHaveTextContent(value);
    }
    expect(getDailyStats).toHaveBeenCalledWith(1);
    expect(screen.getByText("26 décembre 2026")).toBeInTheDocument();
    const item = within(screen.getByRole("listitem"));
    expect(item.getByText("Air Max 90")).toBeInTheDocument();
    expect(item.getByText("Taille 8, Noir")).toBeInTheDocument();
    expect(item.getByText("NK-AIR-MAX-90-8-BLK")).toBeInTheDocument();
    expect(item.getByText("7")).toBeInTheDocument();
  });

  it("shows an average under a minute in seconds", async () => {
    vi.mocked(getDailyStats).mockResolvedValue(makeStats({ avgResponseSeconds: 48 }));
    await renderApp(<StatsView />);
    expect(await valueOf("Réponse moyenne")).toHaveTextContent("48s");
  });

  it("renders a day without tickets", async () => {
    vi.mocked(getDailyStats).mockResolvedValue(EMPTY);
    await renderApp(<StatsView />);
    expect(await valueOf("Demandes")).toHaveTextContent("0");
    expect(await valueOf("Réponse moyenne")).toHaveTextContent("—");
    expect(await valueOf("Taux de rupture")).toHaveTextContent("0%");
    expect(screen.getByText("Aucune demande aujourd'hui.")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("refetches on a ticket event", async () => {
    const { socket } = await renderApp(<StatsView />);
    await valueOf("Demandes");
    expect(getDailyStats).toHaveBeenCalledTimes(1);
    vi.mocked(getDailyStats).mockResolvedValue(makeStats({ totalTickets: 25 }));
    act(() => socket.onTicket("TICKET_CREATED", makeTicket()));
    await waitFor(async () => expect(await valueOf("Demandes")).toHaveTextContent("25"));
    expect(getDailyStats).toHaveBeenCalledTimes(2);
  });

  it("coalesces a burst of events into one extra request", async () => {
    const { socket } = await renderApp(<StatsView />);
    await valueOf("Demandes");
    await act(async () => {
      for (const id of [1, 2, 3, 4]) socket.onTicket("TICKET_UPDATED", makeTicket({ id }));
    });
    expect(getDailyStats).toHaveBeenCalledTimes(3);
  });

  it("keeps the last stats after a failed refresh and recovers", async () => {
    await renderApp(<StatsView />);
    await valueOf("Demandes");
    vi.mocked(getDailyStats).mockRejectedValueOnce(new Error("offline"));
    const refresh = screen.getByRole("button", { name: "Actualiser" });
    await userEvent.click(refresh);
    expect(await screen.findByRole("alert")).toHaveTextContent("Stats non actualisées");
    expect(await valueOf("Demandes")).toHaveTextContent("24");
    await userEvent.click(refresh);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
});
