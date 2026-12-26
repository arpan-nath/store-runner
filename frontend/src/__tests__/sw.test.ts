import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: object) => void;

const source = readFileSync("public/sw.js", "utf8");
const handlers = new Map<string, Handler>();
const showNotification = vi.fn();
const openWindow = vi.fn();
const matchAll = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  matchAll.mockResolvedValue([]);
  const scope = {
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    location: { origin: "https://store.example.com" },
    registration: { showNotification },
    clients: { matchAll, openWindow },
  };
  new Function("self", source)(scope);
});

async function dispatch(type: string, event: object) {
  const waits: unknown[] = [];
  handlers.get(type)?.({ ...event, waitUntil: (work: unknown) => waits.push(work) });
  expect(waits).toHaveLength(1);
  await Promise.all(waits);
}

const click = async (url?: string) => {
  const close = vi.fn();
  await dispatch("notificationclick", { notification: { close, data: url ? { url } : undefined } });
  expect(close).toHaveBeenCalledTimes(1);
};

describe("service worker push", () => {
  it("shows the JSON payload", async () => {
    const payload = { title: "Demande #017", body: "Air Max 90", tag: "t-100", url: "/runner" };
    await dispatch("push", { data: { text: () => JSON.stringify(payload) } });
    expect(showNotification).toHaveBeenCalledExactlyOnceWith("Demande #017", {
      body: "Air Max 90",
      tag: "t-100",
      data: { url: "/runner" },
    });
  });

  it.each([
    ["plain text", { text: () => "Nouvelle demande" }, "Nouvelle demande"],
    ["malformed JSON", { text: () => "{oops" }, "{oops"],
    ["no data", null, undefined],
  ])("falls back on %s", async (_case, data, body) => {
    await dispatch("push", { data });
    expect(showNotification).toHaveBeenCalledExactlyOnceWith("Store Runner", {
      body,
      tag: undefined,
      data: { url: "/" },
    });
  });
});

describe("service worker notification click", () => {
  it("focuses the matching window", async () => {
    const other = { url: "https://store.example.com/stock", focus: vi.fn() };
    const runner = { url: "https://store.example.com/runner", focus: vi.fn() };
    matchAll.mockResolvedValue([other, runner]);
    await click("/runner");
    expect(runner.focus).toHaveBeenCalledTimes(1);
    expect(other.focus).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens a window when none matches, at / by default", async () => {
    await click("/floor");
    expect(openWindow).toHaveBeenLastCalledWith("https://store.example.com/floor");
    await click();
    expect(openWindow).toHaveBeenLastCalledWith("https://store.example.com/");
  });

  it.each([
    ["https://store.example.com/runner", "https://store.example.com/runner"],
    ["/stats", "https://store.example.com/stats"],
  ])("keeps the same-origin target %s", async (url, expected) => {
    await click(url);
    expect(openWindow).toHaveBeenLastCalledWith(expected);
  });

  it.each(["https://evil.com", "//evil.com", "javascript:alert(1)"])(
    "blocks the open redirect %s and falls back to /",
    async (url) => {
      await click(url);
      expect(openWindow).toHaveBeenLastCalledWith("https://store.example.com/");
    },
  );
});
