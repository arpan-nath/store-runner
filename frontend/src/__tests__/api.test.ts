import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import { parseStoreId, resolveWsUrl } from "@/lib/config";
import { parseProfile, DEFAULT_PROFILE } from "@/lib/storage";

const BASE = "http://localhost:8080/api/v1";

const PUSH = {
  storeId: 1,
  role: "RUNNER" as const,
  subscriberName: "Alex",
  endpoint: "https://push.example.com/abc",
  keys: { p256dh: "p", auth: "a" },
};

function stubFetch(status: number, body: string | null) {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("REST client", () => {
  it.each<[string, () => Promise<unknown>, string, string, object | undefined]>([
    ["health", () => api.getHealth(), "GET", "/health", undefined],
    [
      "products",
      () => api.getProducts(1, { q: "air max", inStockOnly: true }),
      "GET",
      "/products?storeId=1&q=air+max&inStockOnly=true",
      undefined,
    ],
    [
      "alternatives",
      () => api.getProductAlternatives(10, 42),
      "GET",
      "/products/10/alternatives?excludeVariantId=42",
      undefined,
    ],
    [
      "stock",
      () => api.patchVariantStock(42, { stockQuantity: 0 }),
      "PATCH",
      "/variants/42/stock",
      { stockQuantity: 0 },
    ],
    ["tickets", () => api.getTickets(1), "GET", "/tickets?storeId=1&status=ACTIVE", undefined],
    ["found", () => api.markTicketFound(7, "Alex"), "POST", "/tickets/7/found", { runnerName: "Alex" }],
    [
      "out of stock",
      () => api.markTicketOutOfStock(7, "Alex"),
      "POST",
      "/tickets/7/out-of-stock",
      { runnerName: "Alex" },
    ],
    [
      "propose",
      () => api.proposeTicketAlternative(7, "Alex", 43),
      "POST",
      "/tickets/7/propose-alternative",
      { runnerName: "Alex", alternativeVariantId: 43 },
    ],
    [
      "respond",
      () => api.respondToAlternative(7, false),
      "POST",
      "/tickets/7/alternative-response",
      { accepted: false },
    ],
    ["complete", () => api.completeTicket(7), "POST", "/tickets/7/complete", {}],
    [
      "cancel",
      () => api.cancelTicket(7, "Camille"),
      "POST",
      "/tickets/7/cancel",
      { associateName: "Camille" },
    ],
    [
      "lookup",
      () => api.lookupProductByCode(1, "  NK AIR/90&8 "),
      "GET",
      "/products/lookup?storeId=1&code=NK%20AIR%2F90%268",
      undefined,
    ],
    ["daily stats", () => api.getDailyStats(3), "GET", "/stores/3/stats/today", undefined],
    ["VAPID key", () => api.getVapidPublicKey(), "GET", "/push/vapid-public-key", undefined],
    ["push subscribe", () => api.subscribePush(PUSH), "POST", "/push/subscribe", PUSH],
    [
      "push unsubscribe",
      () => api.unsubscribePush({ endpoint: PUSH.endpoint }),
      "DELETE",
      "/push/subscribe",
      { endpoint: PUSH.endpoint },
    ],
  ])("%s matches the contract", async (_name, call, method, path, body) => {
    const fetchMock = stubFetch(200, "{}");
    await call();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}${path}`);
    expect(init?.method).toBe(method);
    expect(init?.body).toBe(body && JSON.stringify(body));
  });

  it.each([
    [204, null],
    [200, ""],
    [201, ""],
  ])("accepts an empty %i response for push subscriptions", async (status, body) => {
    stubFetch(status, body);
    await expect(api.subscribePush(PUSH)).resolves.toBeUndefined();
    await expect(api.unsubscribePush({ endpoint: PUSH.endpoint })).resolves.toBeUndefined();
  });

  it("still rejects an empty response where data is expected", async () => {
    stubFetch(200, "");
    await expect(api.getProducts(1)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("recognizes TICKET_CONFLICT", async () => {
    stubFetch(409, JSON.stringify({ code: "TICKET_CONFLICT", message: "x", timestamp: "t" }));
    await expect(api.cancelTicket(7, "Camille")).rejects.toMatchObject({
      code: "TICKET_CONFLICT",
      status: 409,
    });
  });

  it("exposes the API error code, message and timestamp", async () => {
    const body = {
      code: "VARIANT_OUT_OF_STOCK",
      message: "La variante 42 n'est pas en stock.",
      timestamp: "2026-12-26T02:20:00.000Z",
    };
    stubFetch(409, JSON.stringify(body));
    const error: unknown = await api.getHealth().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(api.ApiClientError);
    expect(error).toMatchObject({ ...body, status: 409 });
  });

  it("reports unreadable responses and network failures as NETWORK_ERROR", async () => {
    stubFetch(502, "<html>Bad gateway</html>");
    await expect(api.getHealth()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(api.getHealth()).rejects.toMatchObject({ code: "NETWORK_ERROR", status: 0 });
  });
});

describe("configuration", () => {
  it("derives and normalizes the WebSocket URL", () => {
    expect(resolveWsUrl(undefined, "http://localhost:8080")).toBe("ws://localhost:8080/ws");
    expect(resolveWsUrl("", "https://api.example.com/")).toBe("wss://api.example.com/ws");
    expect(resolveWsUrl("https://rt.example.com/ws", "http://x")).toBe("wss://rt.example.com/ws");
    expect(resolveWsUrl("ws://localhost:8080/ws", "http://x")).toBe("ws://localhost:8080/ws");
  });

  it("falls back to store 1", () => {
    expect([undefined, "", "abc", "0", "3"].map(parseStoreId)).toEqual([1, 1, 1, 1, 3]);
  });

  it("survives a corrupted stored profile", () => {
    expect(parseProfile("{oops")).toEqual(DEFAULT_PROFILE);
    expect(parseProfile('{"name":42,"locale":"de","role":"admin"}')).toEqual(DEFAULT_PROFILE);
  });
});
