import type { IMessage, StompConfig } from "@stomp/stompjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectRealtime, parseEnvelope } from "@/lib/ws";
import type { InventoryWsEvent, TicketWsEvent } from "@/types/api";
import { makeTicket, makeVariant } from "./fixtures";

const stomp = vi.hoisted(() => ({
  configs: [] as unknown[],
  subscribe: vi.fn(),
  activate: vi.fn(),
  deactivate: vi.fn(() => Promise.resolve()),
}));

vi.mock("@stomp/stompjs", () => ({
  Client: class {
    subscribe = stomp.subscribe;
    activate = stomp.activate;
    deactivate = stomp.deactivate;
    constructor(config: unknown) {
      stomp.configs.push(config);
    }
  },
}));

const message = (body: string) => ({ body }) as IMessage;
const TICKET_TYPES = ["TICKET_CREATED", "TICKET_UPDATED"] as const;
const INVENTORY_TYPES = ["INVENTORY_UPDATED"] as const;

describe("parseEnvelope", () => {
  it("accepts a ticket event for the current store", () => {
    const payload = makeTicket();
    const event = parseEnvelope<TicketWsEvent>(
      message(
        JSON.stringify({
          type: "TICKET_CREATED",
          storeId: 1,
          occurredAt: payload.createdAt,
          payload,
        }),
      ),
      1,
      TICKET_TYPES,
    );
    expect(event).toMatchObject({ type: "TICKET_CREATED", storeId: 1, payload: { id: 100 } });
  });

  it("accepts an inventory event and rejects another store or type", () => {
    const payload = makeVariant();
    const body = JSON.stringify({
      type: "INVENTORY_UPDATED",
      storeId: 1,
      occurredAt: payload.updatedAt,
      payload,
    });
    expect(parseEnvelope<InventoryWsEvent>(message(body), 1, INVENTORY_TYPES)?.payload.id).toBe(42);
    expect(parseEnvelope<InventoryWsEvent>(message(body), 2, INVENTORY_TYPES)).toBeNull();
    expect(parseEnvelope<TicketWsEvent>(message(body), 1, TICKET_TYPES)).toBeNull();
  });

  it("returns null for malformed JSON or a payload without a numeric id", () => {
    expect(parseEnvelope<TicketWsEvent>(message("{oops"), 1, TICKET_TYPES)).toBeNull();
    expect(
      parseEnvelope<TicketWsEvent>(
        message(JSON.stringify({ type: "TICKET_UPDATED", storeId: 1, payload: { id: "100" } })),
        1,
        TICKET_TYPES,
      ),
    ).toBeNull();
    expect(
      parseEnvelope<TicketWsEvent>(
        message(JSON.stringify({ type: "TICKET_UPDATED", storeId: 1 })),
        1,
        TICKET_TYPES,
      ),
    ).toBeNull();
  });
});

describe("connectRealtime", () => {
  const callbacks = {
    onStatus: vi.fn(),
    onConnected: vi.fn(),
    onRejected: vi.fn(),
    onTicket: vi.fn(),
    onInventory: vi.fn(),
  };
  const connect = (storeId: number, token: string) => {
    const connection = connectRealtime({ url: "ws://x/ws", storeId, token, ...callbacks });
    const config = stomp.configs.at(-1) as StompConfig;
    const fire = (name: "onConnect" | "onStompError" | "onWebSocketClose") =>
      (config[name] as () => void)();
    return { connection, config, fire };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    stomp.configs.length = 0;
  });

  it.each([
    [1, "jwt-1"],
    [2, "jwt-2"],
  ])("authenticates and subscribes to store %i only", (storeId, token) => {
    const { config, fire } = connect(storeId, token);
    expect(config.connectHeaders).toEqual({ Authorization: `Bearer ${token}` });
    expect(stomp.activate).toHaveBeenCalledTimes(1);
    fire("onConnect");
    expect(stomp.subscribe.mock.calls.map(([topic]: unknown[]) => topic)).toEqual([
      `/topic/stores/${storeId}/tickets`,
      `/topic/stores/${storeId}/inventory`,
    ]);
    expect(callbacks.onConnected).toHaveBeenCalledTimes(1);
  });

  it("reports a refused connection once per series of failures", () => {
    const { fire } = connect(1, "jwt");
    fire("onStompError");
    fire("onWebSocketClose");
    fire("onStompError");
    expect(callbacks.onRejected).toHaveBeenCalledTimes(1);
    fire("onConnect");
    fire("onStompError");
    expect(callbacks.onRejected).toHaveBeenCalledTimes(2);
  });

  it("goes silent once closed", () => {
    const { connection, fire } = connect(1, "jwt");
    connection.close();
    expect(stomp.deactivate).toHaveBeenCalledTimes(1);
    callbacks.onStatus.mockClear();
    fire("onConnect");
    fire("onStompError");
    fire("onWebSocketClose");
    expect(stomp.subscribe).not.toHaveBeenCalled();
    expect(callbacks.onStatus).not.toHaveBeenCalled();
    expect(callbacks.onRejected).not.toHaveBeenCalled();
  });
});
