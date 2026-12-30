import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";
import { resolveWsUrl } from "@/lib/config";
import { clearSession, loadSession, parseSession, saveSession } from "@/lib/session";
import { parseProfile, DEFAULT_PROFILE } from "@/lib/storage";
import { makeStaff } from "./fixtures";

const BASE = "http://localhost:8080/api/v1";

const PUSH = {
  storeId: 1,
  role: "RUNNER" as const,
  subscriberName: "Alex",
  endpoint: "https://push.example.com/abc",
  keys: { p256dh: "p", auth: "a" },
};

const STAFF = { name: "Lina", role: "RUNNER" as const, pin: "4321" };
const VARIANT = { variantSku: "V-1", size: "8", color: "Noir", stockQuantity: 2 };
const PRODUCT = { sku: "P-1", name: "P", brand: "B", category: "c", variants: [VARIANT] };
const IMPORT = {
  mode: "UPSERT" as const,
  dryRun: true,
  items: [{ variantSku: "V-1", stockQuantity: 2 }],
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
      "cancel by request key",
      () => api.cancelByClientRequest("3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318"),
      "POST",
      "/tickets/by-client-request/3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318/cancel",
      undefined,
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
    ["stores", () => api.getStores(), "GET", "/stores", undefined],
    [
      "PIN login",
      () => api.pinLogin({ storeCode: "MTL-01", pin: "1111" }),
      "POST",
      "/auth/pin-login",
      { storeCode: "MTL-01", pin: "1111" },
    ],
    ["me", () => api.getMe(), "GET", "/auth/me", undefined],
    ["staff list", () => api.getStaff(), "GET", "/admin/staff", undefined],
    ["staff creation", () => api.createStaff(STAFF), "POST", "/admin/staff", STAFF],
    [
      "staff update",
      () => api.updateStaff(5, { isActive: false }),
      "PATCH",
      "/admin/staff/5",
      { isActive: false },
    ],
    ["product creation", () => api.createProduct(PRODUCT), "POST", "/admin/products", PRODUCT],
    [
      "product update",
      () => api.updateProduct(10, { name: "X" }),
      "PATCH",
      "/admin/products/10",
      { name: "X" },
    ],
    [
      "variant creation",
      () => api.createVariant(10, VARIANT),
      "POST",
      "/admin/products/10/variants",
      VARIANT,
    ],
    [
      "inventory import",
      () => api.importInventory(IMPORT),
      "POST",
      "/admin/inventory/import",
      IMPORT,
    ],
    [
      "variant update",
      () => api.updateVariant(42, { size: "9" }),
      "PATCH",
      "/admin/variants/42",
      { size: "9" },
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

describe("authentication", () => {
  const session = { token: "jwt-1", expiresAt: "2026-12-27T00:00:00.000Z", staff: makeStaff() };
  const authorization = (fetchMock: ReturnType<typeof stubFetch>, call = 0) =>
    new Headers(fetchMock.mock.calls[call]?.[1]?.headers).get("Authorization");

  beforeEach(() => saveSession(session));
  afterEach(() => clearSession());

  it.each<[string, () => Promise<unknown>]>([
    ["me", () => api.getMe()],
    ["products", () => api.getProducts(1)],
    ["tickets", () => api.getTickets(1)],
    ["ticket creation", () => api.cancelTicket(7, "Camille")],
    ["stock", () => api.patchVariantStock(42, { stockQuantity: 1 })],
    ["lookup", () => api.lookupProductByCode(1, "x")],
    ["stats", () => api.getDailyStats(1)],
    ["push", () => api.subscribePush(PUSH)],
    ["admin", () => api.getStaff()],
  ])("sends the bearer token on %s", async (_name, call) => {
    const fetchMock = stubFetch(200, "{}");
    await call();
    expect(authorization(fetchMock)).toBe("Bearer jwt-1");
  });

  it("never sends it to the public endpoints", async () => {
    const fetchMock = stubFetch(200, "{}");
    await api.getStores();
    await api.pinLogin({ storeCode: "MTL-01", pin: "1111" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect([authorization(fetchMock, 0), authorization(fetchMock, 1)]).toEqual([null, null]);
  });

  it("follows the current session", async () => {
    const fetchMock = stubFetch(200, "{}");
    saveSession({ ...session, token: "jwt-2" });
    await api.getProducts(1);
    clearSession();
    await api.getProducts(1);
    expect([authorization(fetchMock, 0), authorization(fetchMock, 1)]).toEqual([
      "Bearer jwt-2",
      null,
    ]);
  });

  it.each([
    ["an empty body", ""],
    ["an HTML body", "<html></html>"],
    ["an API error", JSON.stringify({ code: "INVALID_CREDENTIALS", message: "x", timestamp: "t" })],
  ])("closes the session on a protected 401 with %s", async (_case, body) => {
    stubFetch(401, body);
    await expect(api.getProducts(1)).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
    expect(loadSession()).toBeNull();
  });

  it("keeps the session when the PIN is wrong, on 403 and on a network failure", async () => {
    stubFetch(401, JSON.stringify({ code: "INVALID_CREDENTIALS", message: "x", timestamp: "t" }));
    await expect(api.pinLogin({ storeCode: "MTL-01", pin: "0000" })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    stubFetch(403, "");
    await expect(api.getStaff()).rejects.toMatchObject({ code: "FORBIDDEN" });
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(api.getMe()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(loadSession()).toEqual(session);
  });

  it("does not sign out the next employee on a late 401", async () => {
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => (answer = resolve)));
    const late = api.getProducts(1);
    saveSession({ ...session, token: "jwt-2" });
    answer(new Response("", { status: 401 }));
    await expect(late).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(loadSession()?.token).toBe("jwt-2");
  });

  it("reads the profile flat or wrapped in staff", async () => {
    stubFetch(200, JSON.stringify(session.staff));
    await expect(api.getMe()).resolves.toEqual(session.staff);
    stubFetch(200, JSON.stringify({ staff: session.staff }));
    await expect(api.getMe()).resolves.toEqual(session.staff);
  });

  it.each([
    "RATE_LIMITED",
    "PIN_ALREADY_IN_USE",
    "STAFF_NAME_EXISTS",
    "LAST_MANAGER_REQUIRED",
    "PRODUCT_SKU_EXISTS",
    "VARIANT_CONFLICT",
  ])("recognizes %s", async (code) => {
    stubFetch(409, JSON.stringify({ code, message: "x", timestamp: "t" }));
    await expect(api.getStaff()).rejects.toMatchObject({ code });
  });

  it("ignores a corrupted stored session", () => {
    expect(parseSession(JSON.stringify(session))).toEqual(session);
    for (const raw of [
      null,
      "{oops",
      "null",
      JSON.stringify({ ...session, token: "" }),
      JSON.stringify({ ...session, staff: { ...session.staff, role: "ADMIN" } }),
      JSON.stringify({ token: "x" }),
    ]) {
      expect(parseSession(raw)).toBeNull();
    }
  });
});

describe("configuration", () => {
  it("derives and normalizes the WebSocket URL", () => {
    expect(resolveWsUrl(undefined, "http://localhost:8080")).toBe("ws://localhost:8080/ws");
    expect(resolveWsUrl("", "https://api.example.com/")).toBe("wss://api.example.com/ws");
    expect(resolveWsUrl("https://rt.example.com/ws", "http://x")).toBe("wss://rt.example.com/ws");
    expect(resolveWsUrl("ws://localhost:8080/ws", "http://x")).toBe("ws://localhost:8080/ws");
  });

  it("survives a corrupted stored profile", () => {
    expect(parseProfile("{oops")).toEqual(DEFAULT_PROFILE);
    expect(parseProfile('{"zone":"Lune","storeCode":42,"locale":"de"}')).toEqual(DEFAULT_PROFILE);
  });
});
