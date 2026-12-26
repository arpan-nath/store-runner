import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStoreRealtime } from "@/hooks/useStoreRealtime";
import { getProducts, getTickets } from "@/lib/api";
import { connectRealtime, type RealtimeOptions } from "@/lib/ws";
import type { TicketsResponse } from "@/types/api";
import { makeProduct, makeTicket, makeVariant } from "./fixtures";

vi.mock("@/lib/ws");
vi.mock("@/lib/api");

const LATER = "2026-12-26T02:15:00.000Z";
let socket: RealtimeOptions;
const active = (items: TicketsResponse["items"]): TicketsResponse => ({
  storeId: 1,
  status: "ACTIVE",
  items,
});

beforeEach(() => {
  vi.mocked(getTickets).mockReset().mockResolvedValue(active([makeTicket()]));
  vi.mocked(getProducts).mockReset().mockResolvedValue({ storeId: 1, items: [makeProduct()] });
  vi.mocked(connectRealtime).mockImplementation((options) => {
    socket = options;
    return { close: () => undefined };
  });
});

async function setup() {
  const hook = renderHook(() => useStoreRealtime({ storeId: 1, token: "jwt" }));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

describe("useStoreRealtime", () => {
  it("reloads tickets and products on load and on every connection", async () => {
    await setup();
    expect(getTickets).toHaveBeenCalledTimes(1);
    for (const calls of [2, 3]) {
      await act(async () => socket.onConnected());
      expect(getTickets).toHaveBeenCalledTimes(calls);
      expect(getProducts).toHaveBeenCalledTimes(calls);
    }
    expect(getTickets).toHaveBeenLastCalledWith(1, "ACTIVE");
  });

  it("keeps events received while a snapshot is loading", async () => {
    const { result } = await setup();
    let deliver: (value: TicketsResponse) => void = () => undefined;
    vi.mocked(getTickets).mockReturnValueOnce(
      new Promise((resolve) => {
        deliver = resolve;
      }),
    );
    act(() => socket.onConnected());
    act(() => {
      socket.onTicket("TICKET_CREATED", makeTicket({ id: 101, ticketNumber: 18 }));
      socket.onInventory(makeVariant({ stockQuantity: 0, isAvailable: false, updatedAt: LATER }));
    });
    await act(async () => deliver(active([makeTicket()])));

    expect(result.current.tickets.map((t) => t.id)).toEqual([100, 101]);
    expect(result.current.products[0]?.variants[0]?.stockQuantity).toBe(0);
  });

  it("never reopens a closed ticket from a late message", async () => {
    const { result } = await setup();
    act(() => result.current.applyTicket(makeTicket({ status: "COMPLETED", updatedAt: LATER })));
    act(() => socket.onTicket("TICKET_UPDATED", makeTicket({ status: "FOUND" })));
    expect(result.current.tickets).toEqual([]);
  });

  it("announces requests and out-of-stock results missed while offline", async () => {
    const { result } = await setup();
    const listener = vi.fn();
    result.current.onTicketEvent(listener);
    const missed = makeTicket({ id: 101, ticketNumber: 18 });
    const out = makeTicket({ status: "OUT_OF_STOCK", updatedAt: LATER });
    vi.mocked(getTickets).mockImplementation((_store, status) =>
      Promise.resolve(active(status === "OUT_OF_STOCK" ? [out] : [missed])),
    );
    await act(async () => socket.onConnected());
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    expect(listener).toHaveBeenCalledWith("created", missed);
    expect(listener).toHaveBeenCalledWith("updated", out);
  });

  it("flags a failed sync and keeps the last known data", async () => {
    const { result } = await setup();
    vi.mocked(getTickets).mockRejectedValue(new Error("offline"));
    await act(async () => result.current.resync());
    expect(result.current.syncFailed).toBe(true);
    expect(result.current.tickets).toHaveLength(1);
  });

  it("stays idle without a session and drops data when it ends", async () => {
    type Session = { storeId: number; token: string } | null;
    vi.mocked(connectRealtime).mockClear();
    const { result, rerender } = renderHook(
      ({ session }: { session: Session }) => useStoreRealtime(session),
      { initialProps: { session: null as Session } },
    );
    await act(async () => result.current.resync());
    expect(getTickets).not.toHaveBeenCalled();
    expect(connectRealtime).not.toHaveBeenCalled();

    rerender({ session: { storeId: 1, token: "jwt" } });
    await waitFor(() => expect(result.current.tickets).toHaveLength(1));
    expect(connectRealtime).toHaveBeenCalledTimes(1);
    const { applyTicket, resync } = result.current;

    rerender({ session: { storeId: 2, token: "jwt-2" } });
    await waitFor(() => expect(getTickets).toHaveBeenLastCalledWith(2, "ACTIVE"));
    // Réponse REST tardive de l'employé précédent.
    vi.mocked(getTickets).mockClear();
    act(() => applyTicket(makeTicket({ id: 500 })));
    await act(async () => resync());
    expect(result.current.tickets.map((t) => t.id)).not.toContain(500);
    expect(getTickets).not.toHaveBeenCalled();

    rerender({ session: null });
    expect(result.current.tickets).toEqual([]);
    expect(result.current.products).toEqual([]);
  });

  it("resyncs when the socket is refused, so an expired token is noticed", async () => {
    await setup();
    await act(async () => socket.onRejected());
    expect(getTickets).toHaveBeenCalledTimes(2);
  });
});
