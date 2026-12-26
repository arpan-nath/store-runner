import { Client, type IMessage } from "@stomp/stompjs";
import type { InventoryWsEvent, Ticket, TicketWsEvent, Variant } from "@/types/api";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected";

export const HEARTBEAT_MS = 10_000;
export const RECONNECT_DELAY_MS = 3_000;
const CONNECTION_TIMEOUT_MS = 10_000;
/** Au-delà, la pastille passe au rouge ; les tentatives continuent en arrière-plan. */
const FAILURES_BEFORE_DISCONNECTED = 3;

export interface RealtimeOptions {
  url: string;
  storeId: number;
  token: string;
  onStatus: (status: ConnectionStatus) => void;
  /** Appelé à chaque connexion établie, une fois les abonnements posés. */
  onConnected: () => void;
  /** Le serveur a refusé la connexion (trame ERROR) ; une fois par série d'échecs. */
  onRejected: () => void;
  onTicket: (type: TicketWsEvent["type"], ticket: Ticket) => void;
  onInventory: (variant: Variant) => void;
}

export interface RealtimeConnection {
  close: () => void;
}

export function parseEnvelope<T extends TicketWsEvent | InventoryWsEvent>(
  message: IMessage,
  storeId: number,
  types: readonly T["type"][],
): T | null {
  try {
    const data = JSON.parse(message.body) as Partial<T> | null;
    const valid =
      data?.storeId === storeId &&
      data.type !== undefined &&
      types.includes(data.type) &&
      typeof data.payload?.id === "number";
    return valid ? (data as T) : null;
  } catch {
    return null;
  }
}

export function connectRealtime(options: RealtimeOptions): RealtimeConnection {
  const { url, storeId, token, onStatus, onConnected, onRejected, onTicket, onInventory } =
    options;
  let closed = false;
  let failures = 0;
  let rejected = false;

  const client = new Client({
    brokerURL: url,
    connectHeaders: { Authorization: `Bearer ${token}` },
    heartbeatIncoming: HEARTBEAT_MS,
    heartbeatOutgoing: HEARTBEAT_MS,
    reconnectDelay: RECONNECT_DELAY_MS,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    onConnect: () => {
      if (closed) return;
      failures = 0;
      rejected = false;
      client.subscribe(`/topic/stores/${storeId}/tickets`, (message) => {
        const event = parseEnvelope<TicketWsEvent>(message, storeId, [
          "TICKET_CREATED",
          "TICKET_UPDATED",
        ]);
        if (event && !closed) onTicket(event.type, event.payload);
      });
      client.subscribe(`/topic/stores/${storeId}/inventory`, (message) => {
        const event = parseEnvelope<InventoryWsEvent>(message, storeId, ["INVENTORY_UPDATED"]);
        if (event && !closed) onInventory(event.payload);
      });
      onStatus("connected");
      onConnected();
    },
    onStompError: () => {
      if (closed || rejected) return;
      rejected = true;
      onRejected();
    },
    onWebSocketClose: () => {
      if (closed) return;
      failures += 1;
      onStatus(failures >= FAILURES_BEFORE_DISCONNECTED ? "disconnected" : "reconnecting");
    },
  });

  onStatus("connecting");
  client.activate();

  return {
    close: () => {
      closed = true;
      void client.deactivate();
    },
  };
}
