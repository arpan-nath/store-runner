import type { IMessage } from "@stomp/stompjs";
import { describe, expect, it } from "vitest";
import { parseEnvelope } from "@/lib/ws";
import type { InventoryWsEvent, TicketWsEvent } from "@/types/api";
import { makeTicket, makeVariant } from "./fixtures";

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
