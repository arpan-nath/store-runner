import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxFailure, OutboxItem } from "@/lib/outboxStore";
import type { OutboxView } from "@/lib/outbox";
import type { CreateTicketRequest, Ticket } from "@/types/api";

/** File d'envoi seule, avec le vrai `api.ts` : seul `fetch` est simulé. */

const MINUTE = 60_000;
const START = new Date("2026-12-29T15:00:00.000Z").getTime();
const tick = globalThis.setImmediate;
const turn = () => new Promise<void>((resolve) => tick(resolve));

interface Call {
  path: string;
  body: Record<string, unknown>;
}
type Answer = Response | Error;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const apiError = (status: number, code: string) =>
  json(status, { code, message: code, timestamp: "t" });
const offline = () => new TypeError("Failed to fetch");
const down = () => apiError(503, "INTERNAL_ERROR");

let calls: Call[] = [];
let onCreate: (body: CreateTicketRequest) => Answer | Promise<Answer>;
let onCancel: (key: string) => Answer | Promise<Answer>;
let onHealth: () => Answer | Promise<Answer>;
let tickets: Map<string, Ticket>;
/** Clés annulées avant la création (§4.22). */
let cancelledKeys: Set<string>;
let stopAll: (() => void)[] = [];

/** Serveur idempotent : un ticket par `clientRequestId`. */
function accept(body: CreateTicketRequest): Response {
  if (cancelledKeys.has(body.clientRequestId)) return apiError(409, "REQUEST_CANCELLED");
  const known = tickets.get(body.clientRequestId);
  if (known) return json(200, known);
  const id = 100 + tickets.size + 1;
  const ticket = {
    id,
    storeId: 1,
    ticketNumber: id - 100,
    requestedVariantId: body.requestedVariantId,
    status: "PENDING",
    createdAt: "t",
    updatedAt: "t",
    clientRequestId: body.clientRequestId,
  } as Ticket;
  tickets.set(body.clientRequestId, ticket);
  return json(201, ticket);
}

/** Réponse partie avant l'annulation, reçue après. */
const ticketOf = (body: CreateTicketRequest) => ({
  id: 101,
  storeId: 1,
  ticketNumber: 1,
  requestedVariantId: body.requestedVariantId,
  createdAt: "t",
  updatedAt: "t",
  clientRequestId: body.clientRequestId,
});

const cancelled = (key: string) => {
  const known = tickets.get(key);
  if (!known) {
    cancelledKeys.add(key);
    return json(200, {
      clientRequestId: key,
      outcome: "CANCELLED_BEFORE_CREATION",
      ticket: null,
    });
  }
  const ticket: Ticket = { ...known, status: "CANCELLED" };
  tickets.set(key, ticket);
  return json(200, { clientRequestId: key, outcome: "CANCELLED", ticket });
};
const claimed = (status: string) =>
  json(409, {
    code: "TICKET_ALREADY_CLAIMED",
    message: `Le ticket est déjà pris en charge par un runner (statut ${status}).`,
    timestamp: "t",
  });

/** Laisse finir IndexedDB et les promesses, sans avancer l'horloge simulée. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 3000; i += 1) {
    if (check()) return;
    await turn();
  }
  throw new Error("Condition never met");
}
async function idle(): Promise<void> {
  for (let i = 0; i < 150; i += 1) await turn();
}
/** Par pas d'une seconde, pour que les essais s'enchaînent ; d'un coup pour les longues attentes. */
async function advance(ms: number): Promise<void> {
  const step = ms > 2 * MINUTE ? ms : 1_000;
  for (let left = ms; left > 0; left -= step) {
    await vi.advanceTimersByTimeAsync(Math.min(step, left));
    await idle();
  }
}

/** Modules neufs : même effet qu'un rechargement de l'app. */
async function open() {
  vi.resetModules();
  const [{ startOutbox }, { saveSession }, { makeStaff, TOKEN }] = await Promise.all([
    import("@/lib/outbox"),
    import("@/lib/session"),
    import("./fixtures"),
  ]);
  const signIn = () => saveSession({ token: TOKEN, expiresAt: "", staff: makeStaff() });
  signIn();
  let view: OutboxView = { queued: [], failed: [] };
  const events: string[] = [];
  const failures: OutboxFailure[] = [];
  const outbox = startOutbox({
    owner: "1:1",
    onChange: (next) => (view = next),
    onDelivered: (ticket) => events.push(`sent ${ticket.requestedVariantId}`),
    onFailed: (failure) => {
      failures.push(failure);
      events.push(`failed ${failure.code}`);
    },
    onCancelled: (item, ticket) =>
      events.push(`cancelled ${item.body.requestedVariantId} ${ticket?.id ?? "local"}`),
    onTicket: (ticket) => events.push(`ticket ${ticket.requestedVariantId}`),
    onTaken: (item, status) => events.push(`taken ${item.body.requestedVariantId} ${status}`),
    onUnconfirmed: (item) => events.push(`unconfirmed ${item.body.requestedVariantId}`),
    onSettled: () => undefined,
  });
  stopAll.push(outbox.stop);
  const send = (variant: number) =>
    outbox.send(
      { storeId: 1, requestedVariantId: variant, associateName: "Camille", zoneLabel: "Femme" },
      { productName: "Air Max 90", size: String(variant), color: "Noir" },
    );
  const id = (variant: number) => card(variant)?.id ?? "";
  const card = (variant: number) =>
    view.queued.find((x) => x.body.requestedVariantId === variant);
  return { outbox, events, failures, send, signIn, card, id, view: () => view };
}

const posts = () => calls.filter((x) => x.path === "/tickets");
const variants = () => posts().map((x) => x.body.requestedVariantId);
const probes = () => calls.filter((x) => x.path === "/health");
const cancels = () => calls.filter((x) => x.path.endsWith("/cancel")).map((x) => x.path);
const online = () => window.dispatchEvent(new Event("online"));
const setOnLine = (value: boolean) =>
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
const setVisibility = (value: DocumentVisibilityState) =>
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(value);

beforeEach(async () => {
  await idle(); // Suppression de la base du test précédent.
  vi.resetModules();
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    now: START,
  });
  vi.spyOn(Math, "random").mockReturnValue(1); // Délai maximal, sans aléa.
  calls = [];
  tickets = new Map();
  cancelledKeys = new Set();
  onCreate = accept;
  onCancel = cancelled;
  onHealth = offline;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
    calls.push({ path, body });
    const key = /^\/tickets\/by-client-request\/([^/]+)\/cancel$/.exec(path)?.[1];
    const answer = await (path === "/health"
      ? onHealth()
      : key
        ? onCancel(key)
        : onCreate(body as unknown as CreateTicketRequest));
    if (answer instanceof Error) throw answer;
    return answer;
  });
});
afterEach(() => {
  for (const stop of stopAll) stop();
  stopAll = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("server failures", () => {
  it("holds the order for two failures, then lets the next request through", async () => {
    onCreate = (body) => (body.requestedVariantId === 1 ? down() : accept(body));
    const app = await open();
    await app.send(1);
    expect(variants()).toEqual([1]);
    void app.send(2); // Deuxième échec de la tête : la suivante attend, avec la même cause.
    await idle();
    expect(variants()).toEqual([1, 1]);
    expect(app.card(2)).toMatchObject({ phase: "waiting", reason: "server" });

    await advance(2_000);
    expect(variants()).toEqual([1, 1, 1, 2]);
    expect(app.events).toEqual(["sent 2"]);
    expect(app.card(1)).toMatchObject({ phase: "waiting", reason: "server" });

    // Les suivantes n'attendent pas la demande en pause, et ne la relancent pas.
    expect(await app.send(3)).toBe("sent");
    await idle();
    expect(variants()).toEqual([1, 1, 1, 2, 3]);
    onCreate = accept;
    await advance(4_000);
    expect(app.events).toEqual(["sent 2", "sent 3", "sent 1"]);
    const first = posts().filter((x) => x.body.requestedVariantId === 1);
    expect(new Set(first.map((x) => x.body.clientRequestId)).size).toBe(1);
  });

  it("retries a paused request on an explicit trigger, and keeps its count on reload", async () => {
    onCreate = down;
    let app = await open();
    await app.send(1);
    await advance(4_000);
    expect(posts()).toHaveLength(3);
    app.outbox.stop();

    app = await open();
    await until(() => posts().length === 4);
    await until(() => app.card(1)?.serverFailures === 4);
    expect(app.card(1)?.reason).toBe("server");
    expect(await app.send(2)).toBe("queued");
    onCreate = accept;
    online();
    await until(() => app.events.length === 2);
    expect(app.view().queued).toEqual([]);
  });

  it("stops at a network failure without counting it, even after many attempts", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    void app.send(2);
    await advance(60_000);
    expect(posts().length).toBeGreaterThan(4);
    expect(new Set(variants())).toEqual(new Set([1]));
    expect(app.card(1)).toMatchObject({ reason: "network", serverFailures: 0 });
    expect(app.card(2)?.reason).toBe("network");
  });

  describe("a POST rejected by fetch while the browser is online", () => {
    const healthy = () => json(200, { status: "UP", timestamp: "t" });
    const rejectFirst = (body: CreateTicketRequest) =>
      body.requestedVariantId === 1 ? offline() : accept(body);

    it("counts as a server failure when /health answers", async () => {
      onCreate = rejectFirst;
      onHealth = healthy;
      const timeouts = vi.spyOn(AbortSignal, "timeout");
      const app = await open();
      expect(await app.send(1)).toBe("queued");
      expect(app.card(1)).toMatchObject({ reason: "server", serverFailures: 1 });
      expect(probes()).toHaveLength(1);
      expect(timeouts).toHaveBeenCalledWith(3_000);
      void app.send(2);
      await idle();
      expect(variants()).toEqual([1, 1]);
      expect(app.card(2)).toMatchObject({ phase: "waiting", reason: "server" });

      await advance(1_000);
      expect(variants()).toEqual([1, 1, 1, 2]);
      expect(app.events).toEqual(["sent 2"]);
      expect(app.card(1)).toMatchObject({ phase: "waiting", reason: "server" });
      expect(probes()).toHaveLength(4); // Un contrôle neuf par échec, et celui de la reprise.

      onCreate = accept;
      await advance(4_000);
      expect(app.events).toEqual(["sent 2", "sent 1"]);
    });

    it.each([
      ["fails too", offline],
      ["is answered by a portal", () => new Response("<html>Portal</html>", { status: 200 })],
    ])("stays a network failure when /health %s", async (_case, answer) => {
      onCreate = rejectFirst;
      onHealth = answer;
      const app = await open();
      await app.send(1);
      void app.send(2);
      await advance(30_000);
      expect(posts()).toHaveLength(6); // Les contrôles de reprise n'ajoutent aucun essai.
      expect(probes().length).toBeGreaterThan(posts().length);
      expect(new Set(variants())).toEqual(new Set([1]));
      expect(app.card(1)).toMatchObject({ reason: "network", serverFailures: 0 });
      expect(app.events).toEqual([]);
    });

    it("is a network failure, without a check, if the device went offline meanwhile", async () => {
      onCreate = () => {
        setOnLine(false);
        return offline();
      };
      onHealth = healthy;
      const app = await open();
      expect(await app.send(1)).toBe("queued");
      expect(app.card(1)).toMatchObject({ reason: "network", serverFailures: 0 });
      expect(probes()).toEqual([]);
    });

    it("still checks when the offline flag is known to be wrong", async () => {
      setOnLine(false);
      onCreate = offline;
      onHealth = healthy;
      const app = await open();
      app.outbox.trustNetwork();
      await app.send(1);
      expect(app.card(1)).toMatchObject({ reason: "server", serverFailures: 1 });
    });

    it("applies to /cancel", async () => {
      onCreate = offline;
      const app = await open();
      await app.send(1);
      onCreate = accept;
      onCancel = offline;
      onHealth = healthy;
      await app.outbox.cancel(app.id(1));
      await until(() => app.card(1)?.serverFailures === 1);
      expect(app.card(1)?.phase).toBe("cancelling");
      await advance(7_000); // 2 + 4 s
      expect(app.card(1)?.serverFailures).toBeGreaterThanOrEqual(3);
      expect(await app.send(2)).toBe("sent");
      onCancel = cancelled;
      await advance(10_000);
      expect(app.events).toEqual(["sent 2", "cancelled 1 local"]);
    });
  });

  it.each([
    ["an HTML 403", () => new Response("<html>Blocked</html>", { status: 403 })],
    ["an empty 403", () => new Response("", { status: 403 })],
    ["an HTML 502", () => new Response("<html>Bad gateway</html>", { status: 502 })],
    ["a 2xx that is not a ticket", () => json(200, {})],
  ])("retries after %s", async (_case, answer) => {
    onCreate = answer;
    const app = await open();
    expect(await app.send(1)).toBe("queued");
    expect(app.card(1)?.reason).toBe("server");
    onCreate = accept;
    await advance(1_000);
    expect(app.events).toEqual(["sent 1"]);
  });

  it("still treats a JSON 403 as final", async () => {
    onCreate = () => apiError(403, "FORBIDDEN");
    const app = await open();
    expect(await app.send(1)).toBe("failed");
    expect(app.events).toEqual(["failed FORBIDDEN"]);
    expect(app.failures[0]?.item.productName).toBe("Air Max 90");
  });

  it.each([
    ["visible", 10_000],
    ["hidden", 30_000],
  ] as const)("waits at most the cap while %s", async (state, cap) => {
    setVisibility(state);
    onCreate = offline;
    const app = await open();
    await app.send(1);
    await advance(120_000);
    const before = posts().length;
    // Se cale sur un essai, puis mesure l'écart jusqu'au suivant.
    while (posts().length === before) await advance(1_000);
    const next = posts().length;
    await advance(cap - 1_500);
    expect(posts()).toHaveLength(next);
    await advance(2_000);
    expect(posts()).toHaveLength(next + 1);
  });
});

describe("server recovery", () => {
  const healthy = () => json(200, { status: "UP", timestamp: "t" });
  const keys = () => new Set(posts().map((x) => x.body.clientRequestId));
  /** Trois échecs : en pause, puis plus aucun essai avant `retryAt`. */
  async function paused(answer: () => Answer) {
    onCreate = answer;
    const app = await open();
    await app.send(1);
    for (const count of [2, 3]) {
      app.outbox.flush();
      await until(() => app.card(1)?.serverFailures === count);
    }
    await idle();
    expect(posts()).toHaveLength(3);
    return app;
  }
  /** Temps simulé entre le retour du serveur et la livraison. */
  async function timeToDeliver(app: { events: string[] }): Promise<number> {
    const start = Date.now();
    while (app.events.length === 0 && Date.now() - start < 15_000) await advance(100);
    return Date.now() - start;
  }

  it.each([3_000, 8_000, 20_000, 40_000])(
    "delivers in under 2 s when only the POST was cut, for %i ms",
    async (hold) => {
      onHealth = healthy;
      onCreate = offline;
      const app = await open();
      await app.send(1);
      await advance(hold);
      expect(app.card(1)?.serverFailures).toBeGreaterThanOrEqual(3);
      const before = posts().length;
      await advance(300); // Retour entre deux contrôles.
      onCreate = accept;
      expect(await timeToDeliver(app)).toBeLessThan(1_500);
      expect(posts().length - before).toBeLessThanOrEqual(2);
      expect(keys().size).toBe(1);
      expect(tickets.size).toBe(1);
    },
  );

  it("delivers a paused request in under 2 s once /health answers again", async () => {
    const app = await paused(down);
    await advance(20_000);
    const before = posts().length;
    onCreate = accept;
    onHealth = healthy;
    expect(await timeToDeliver(app)).toBeLessThan(1_500);
    expect(posts()).toHaveLength(before + 1);
    expect(keys().size).toBe(1);
  });

  it("delivers in under 2 s after a full outage, even if a check hangs", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    await advance(30_000);
    onHealth = () => new Promise(() => undefined);
    await advance(1_000);
    onCreate = accept;
    onHealth = healthy;
    expect(await timeToDeliver(app)).toBeLessThan(1_500);
    expect(keys().size).toBe(1);
  });

  it("does not relaunch on an API error from /health", async () => {
    const app = await paused(down);
    onHealth = down;
    await advance(1_000);
    expect(probes().length).toBeGreaterThan(0);
    expect(posts()).toHaveLength(3);
    expect(app.card(1)?.serverFailures).toBe(3);
  });

  it("sends once, at once, when several recovery signals arrive together", async () => {
    const app = await paused(down);
    onCreate = accept;
    const now = Date.now();
    const since = performance.now();
    app.outbox.recover(since);
    app.outbox.recover(since);
    app.outbox.recover();
    await until(() => app.events.length > 0);
    await idle();
    expect(Date.now()).toBe(now);
    expect(app.events).toEqual(["sent 1"]);
    expect(posts()).toHaveLength(4);
    expect(keys().size).toBe(1);
  });

  it("ignores a signal older than the last attempt", async () => {
    const app = await paused(down);
    const since = performance.now();
    app.outbox.recover();
    await until(() => app.card(1)?.serverFailures === 4);
    await idle();
    app.outbox.recover(since);
    await idle();
    expect(posts()).toHaveLength(4);
  });

  it("ignores a /health answer older than the last attempt", async () => {
    const app = await paused(down);
    let answer: (response: Response) => void = () => undefined;
    onHealth = () => new Promise((resolve) => (answer = resolve));
    await advance(1_000);
    app.outbox.flush();
    await until(() => app.card(1)?.serverFailures === 4);
    await idle();
    answer(healthy());
    await idle();
    expect(posts()).toHaveLength(4);
  });

  it("merges signals received during a POST into one retry, never in parallel", async () => {
    const app = await paused(down);
    let inFlight = 0;
    let most = 0;
    let fail: () => void = () => undefined;
    onCreate = async (body) => {
      most = Math.max(most, (inFlight += 1));
      if (posts().length === 4) await new Promise<void>((resolve) => (fail = resolve));
      inFlight -= 1;
      return posts().length === 4 ? down() : accept(body);
    };
    app.outbox.flush();
    await until(() => posts().length === 4);
    app.outbox.recover();
    app.outbox.recover();
    await idle();
    expect(posts()).toHaveLength(4);
    fail();
    await until(() => app.events.length > 0);
    await idle();
    expect(posts()).toHaveLength(5);
    expect(most).toBe(1);
  });

  it("lets later requests through when a recovered one fails again", async () => {
    const app = await paused(down);
    onCreate = (body) => (body.requestedVariantId === 1 ? down() : accept(body));
    onHealth = healthy;
    await advance(3_000);
    expect(app.card(1)?.serverFailures).toBeGreaterThan(3);
    expect(await app.send(2)).toBe("sent");
    expect(app.card(1)?.phase).toBe("waiting");
  });

  it("does not check nor send when nothing is waiting", async () => {
    onHealth = healthy;
    const app = await open();
    await app.send(1);
    app.outbox.recover();
    await advance(10_000);
    expect(posts()).toHaveLength(1);
    expect(probes()).toEqual([]);
  });

  it.each([
    ["the page is hidden", () => void setVisibility("hidden")],
    ["the outbox stops", (stop: () => void) => stop()],
    ["the request expires", () => void vi.setSystemTime(START + 31 * MINUTE)],
  ])("stops checking when %s", async (_case, act) => {
    const app = await paused(down);
    await advance(2_000);
    expect(probes()).toHaveLength(2);
    act(app.outbox.stop);
    onHealth = healthy;
    const before = posts().length;
    await advance(1_500); // Avant l'essai suivant prévu par le recul (4 s).
    expect(probes()).toHaveLength(2);
    expect(posts()).toHaveLength(before);
  });

  it("stops checking after a 401", async () => {
    const app = await paused(down);
    onCreate = () => apiError(401, "UNAUTHORIZED");
    onHealth = healthy;
    await advance(1_000);
    expect(posts()).toHaveLength(4);
    await advance(20_000);
    expect(posts()).toHaveLength(4);
    expect(probes()).toHaveLength(1);
    expect(app.card(1)).toBeDefined();
  });
});

describe("wrong offline flag", () => {
  it("probes the server while held, without touching the request, then sends", async () => {
    setOnLine(false);
    const app = await open();
    expect(await app.send(1)).toBe("queued");
    await idle();
    const before = app.view();
    await advance(20_000); // 1 + 2 + 4 + 8 s
    expect(probes()).toHaveLength(4);
    onHealth = () => new Response("<html>Portal</html>", { status: 200 });
    await advance(20_000); // Puis toutes les 10 s.
    expect(probes()).toHaveLength(6);
    expect(posts()).toEqual([]);
    expect(app.view()).toBe(before); // Aucun nouvel affichage pendant l'attente.
    expect(app.card(1)?.attempted).toBe(false);

    onHealth = () => json(200, { status: "UP", timestamp: "t" });
    await advance(10_000);
    expect(app.events).toEqual(["sent 1"]);
    expect(variants()).toEqual([1]);
    await advance(30_000);
    expect(probes()).toHaveLength(7);
  });
});

describe("cancel", () => {
  it("marks the request as attempted before the POST leaves", async () => {
    const { readOutbox } = await import("@/lib/outboxStore");
    const seen: (boolean | undefined)[] = [];
    onCreate = async (body) => {
      seen.push((await readOutbox("1:1")).queued[0]?.attempted);
      return accept(body);
    };
    const app = await open();
    await app.send(1);
    expect(seen).toEqual([true]);
  });

  it.each(["IndexedDB", "localStorage"])("deletes an unsent request locally (%s)", async (where) => {
    if (where === "localStorage") vi.stubGlobal("indexedDB", undefined);
    setOnLine(false);
    const app = await open();
    expect(await app.send(1)).toBe("queued");
    expect(app.card(1)).toMatchObject({ phase: "waiting", reason: "network" });
    await app.outbox.cancel(app.card(1)?.id ?? "");
    expect(app.events).toEqual(["cancelled 1 local"]);
    setOnLine(true);
    online();
    await idle();
    expect(calls).toEqual([]);
  });

  it.each(["IndexedDB", "localStorage"])(
    "keeps the cancellation across a reload, then sends it alone (%s)",
    async (where) => {
      if (where === "localStorage") vi.stubGlobal("indexedDB", undefined);
      // Réponse perdue : le ticket existe, le téléphone ne le sait pas.
      onCreate = (body) => {
        accept(body);
        return offline();
      };
      let app = await open();
      await app.send(1);
      const id = app.id(1);
      setOnLine(false);
      await app.outbox.cancel(id);
      expect(app.card(1)?.phase).toBe("cancelling");
      expect(cancels()).toEqual([]);
      app.outbox.stop();

      vi.setSystemTime(START + 20 * MINUTE);
      app = await open();
      await until(() => app.card(1)?.phase === "cancelling");
      onCreate = accept;
      setOnLine(true);
      online();
      await until(() => app.events.length > 0);
      expect(app.events).toEqual(["cancelled 1 101"]);
      expect(cancels()).toEqual([`/tickets/by-client-request/${id}/cancel`]);
      expect(posts()).toHaveLength(1);
      await until(() => app.view().queued.length === 0);
    },
  );

  it("sends no body, and goes out again after an outage", async () => {
    onCreate = offline;
    onCancel = offline;
    const app = await open();
    await app.send(1);
    await app.outbox.cancel(app.id(1));
    await advance(20_000);
    expect(cancels().length).toBeGreaterThan(1);
    expect(app.card(1)).toMatchObject({ phase: "cancelling", reason: "network" });
    onCancel = cancelled;
    onHealth = () => json(200, { status: "UP", timestamp: "t" });
    await advance(2_000);
    expect(app.events).toEqual(["cancelled 1 local"]);
    expect(calls.findLast((x) => x.path.endsWith("/cancel"))?.body).toEqual({});
    expect(posts()).toHaveLength(1);
  });

  it("retries after a transient failure, and keeps the intent on a 401", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    onCancel = down;
    await app.outbox.cancel(app.id(1));
    await until(() => cancels().length === 1);
    await idle();
    expect(app.card(1)).toMatchObject({ phase: "cancelling", serverFailures: 1 });
    onCancel = () => apiError(401, "UNAUTHORIZED");
    await advance(10_000);
    expect(cancels()).toHaveLength(2);
    expect(app.card(1)?.phase).toBe("cancelling");

    app.signIn();
    onCancel = cancelled;
    app.outbox.flush();
    await until(() => app.events.length > 0);
    expect(app.events).toEqual(["cancelled 1 local"]);
  });

  it("does not take an unexpected 200 for a confirmation", async () => {
    onCreate = offline;
    onCancel = () => json(200, {});
    const app = await open();
    await app.send(1);
    await app.outbox.cancel(app.id(1));
    await until(() => app.card(1)?.serverFailures === 1);
    expect(app.card(1)?.phase).toBe("cancelling");
    expect(app.events).toEqual([]);
  });

  it("lets later requests through after three failures, then gives up visibly", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    const id = app.id(1);
    onCreate = accept;
    onCancel = down;
    await app.outbox.cancel(id);
    await advance(7_000); // 2 + 4 s
    expect(app.card(1)?.serverFailures).toBeGreaterThanOrEqual(3);
    expect(await app.send(2)).toBe("sent");

    // Des essais jusqu'au bout, puis plus aucun, même sur un déclencheur explicite.
    for (let i = 0; i < 29; i += 1) await vi.advanceTimersByTimeAsync(MINUTE);
    await idle();
    expect(app.card(1)?.phase).toBe("cancelling");
    await advance(MINUTE);
    expect(app.card(1)).toMatchObject({ phase: "unconfirmed", item: { productName: "Air Max 90" } });
    expect(app.events).toEqual(["sent 2", "unconfirmed 1"]);
    const tried = cancels().length;
    onCancel = cancelled;
    online();
    await advance(5 * MINUTE);
    expect(cancels()).toHaveLength(tried);

    await app.outbox.resend(id);
    await until(() => app.events.length === 3);
    expect(app.events[2]).toBe("cancelled 1 local");
    expect(new Set(cancels())).toEqual(new Set([`/tickets/by-client-request/${id}/cancel`]));
    expect(variants()).toEqual([1, 2]);
  });

  it("stays unconfirmed after a reload, until removed for good", async () => {
    onCreate = offline;
    onCancel = down;
    let app = await open();
    await app.send(1);
    await app.outbox.cancel(app.id(1));
    await idle();
    app.outbox.stop();
    vi.setSystemTime(START + 31 * MINUTE);
    calls = [];
    app = await open();
    await until(() => app.card(1)?.phase === "unconfirmed");
    app.outbox.dismiss(app.id(1));
    expect(app.view().queued).toEqual([]);
    await idle();
    app.outbox.stop();
    app = await open();
    await idle();
    expect(app.view()).toEqual({ queued: [], failed: [] });
    expect(calls).toEqual([]);
  });

  it.each([
    ["the role changed", 403, "FORBIDDEN"],
    ["the key is malformed", 400, "VALIDATION_ERROR"],
  ])("gives up at once, visibly, when %s", async (_case, status, code) => {
    onCreate = offline;
    onCancel = () => apiError(status, code);
    let app = await open();
    await app.send(1);
    await app.outbox.cancel(app.id(1));
    await until(() => app.card(1)?.phase === "unconfirmed");
    expect(app.events).toEqual(["unconfirmed 1"]);
    app.outbox.stop();
    app = await open();
    await until(() => app.card(1)?.phase === "unconfirmed");
    expect(app.card(1)?.refusal).toBe(code);
    await advance(20_000);
    expect(cancels()).toHaveLength(1);
    onCancel = cancelled;
    await app.outbox.resend(app.id(1));
    await until(() => app.view().queued.length === 0);
    expect(app.events.at(-1)).toBe("cancelled 1 local");
  });

  it.each([
    ["FOUND", () => claimed("FOUND"), "FOUND"],
    ["COMPLETED", () => claimed("COMPLETED"), "COMPLETED"],
    ["no readable status", () => apiError(409, "TICKET_ALREADY_CLAIMED"), "null"],
  ])("closes when a runner was faster (%s)", async (_case, answer, status) => {
    onCreate = offline;
    onCancel = answer;
    const app = await open();
    await app.send(1);
    await app.outbox.cancel(app.id(1));
    await until(() => app.events.length > 0);
    await idle();
    expect(app.events).toEqual([`taken 1 ${status}`]);
    expect(app.view()).toEqual({ queued: [], failed: [] });
  });

  describe("while the POST is in flight", () => {
    const stored = async () => {
      const { queued, failed } = await (await import("@/lib/outboxStore")).readOutbox("1:1");
      return [...queued, ...failed];
    };
    /** Demande partie, annulée avant la réponse ; `reply` fait répondre le POST. */
    async function inFlight() {
      let reply: (answer: Answer) => void = () => undefined;
      onCreate = () => new Promise((resolve) => (reply = resolve));
      const app = await open();
      const sent = app.send(1);
      await until(() => posts().length === 1);
      const body = posts()[0]?.body as unknown as CreateTicketRequest;
      return { app, sent, id: app.id(1), body, reply: (x: Answer) => reply(x) };
    }
    const path = (id: string) => `/tickets/by-client-request/${id}/cancel`;

    it("is stored, then sent at once, although the POST never ends", async () => {
      const { app, sent, id } = await inFlight();
      const seen: OutboxItem[] = [];
      onCancel = async (key) => {
        seen.push(...((await stored()) as OutboxItem[]));
        return cancelled(key);
      };
      await app.outbox.cancel(id);
      expect(await sent).toBe("cancelled");
      await until(() => app.events.length > 0); // Sans avancer l'horloge.
      expect(cancels()).toEqual([path(id)]);
      expect(seen).toMatchObject([{ id, cancelling: true }]);
      expect(app.events).toEqual(["cancelled 1 local"]);
      expect(app.view()).toEqual({ queued: [], failed: [] });
      await idle();
      expect(await stored()).toEqual([]);
      expect(posts()).toHaveLength(1);
    });

    it("does not wait for the POST of another request", async () => {
      onCreate = (body) =>
        body.requestedVariantId === 1 ? down() : new Promise<Answer>(() => undefined);
      const app = await open();
      await app.send(1);
      await advance(3_000); // Trois échecs : la première laisse passer la suivante.
      void app.send(2);
      await until(() => variants().at(-1) === 2);
      await app.outbox.cancel(app.id(1));
      await until(() => app.events.length > 0);
      expect(app.events).toEqual(["cancelled 1 local"]);
      expect(app.card(2)?.phase).toBe("sending");
    });

    it("does not wait for the lock held by another tab", async () => {
      onCreate = offline;
      const app = await open();
      await app.send(1);
      const request = vi.fn(() => new Promise(() => undefined));
      Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
      try {
        app.outbox.flush();
        await until(() => request.mock.calls.length > 0);
        await app.outbox.cancel(app.id(1));
        await until(() => app.events.length > 0);
        expect(app.events).toEqual(["cancelled 1 local"]);
        expect(posts()).toHaveLength(1);
      } finally {
        Reflect.deleteProperty(navigator, "locks");
      }
    });

    it.each<[string, (body: CreateTicketRequest) => Answer]>([
      ["REQUEST_CANCELLED", accept],
      ["a late 201", (body) => json(201, { ...ticketOf(body), status: "PENDING" })],
      ["a late 200, already cancelled", (body) => json(200, { ...ticketOf(body), status: "CANCELLED" })],
      ["another refusal", () => apiError(409, "VARIANT_OUT_OF_STOCK")],
      ["a 503", down],
      ["a network error", offline],
      ["a 401", () => apiError(401, "UNAUTHORIZED")],
    ])("stays cancelled, silently, when the POST then gets %s", async (_case, answer) => {
      const { app, id, body, reply } = await inFlight();
      await app.outbox.cancel(id);
      await until(() => app.events.length > 0);
      const before = app.view();
      reply(answer(body));
      await advance(5_000);
      expect(app.events).toEqual(["cancelled 1 local"]);
      expect(app.view()).toEqual({ queued: [], failed: [] });
      expect(before).toEqual({ queued: [], failed: [] });
      expect(await stored()).toEqual([]);
      expect(cancels()).toEqual([path(id)]);
      expect(posts()).toHaveLength(1);

      app.signIn(); // Après le 401 ; sans effet sinon.
      onCreate = accept;
      app.outbox.flush();
      expect(await app.send(2)).toBe("sent"); // La suite de la file n'est pas touchée.
    });

    it("gets CANCELLED when the POST won, before its response arrives", async () => {
      const { app, id, body, reply } = await inFlight();
      const answer = accept(body); // Ticket créé, réponse encore en route.
      await app.outbox.cancel(id);
      await until(() => app.events.length > 0);
      expect(app.events).toEqual(["cancelled 1 101"]);
      reply(answer);
      await advance(3_000);
      expect(app.events).toEqual(["cancelled 1 101"]);
      expect(tickets.get(id)?.status).toBe("CANCELLED");
      expect(app.view()).toEqual({ queued: [], failed: [] });
      expect(cancels()).toHaveLength(1);
    });

    it("is not sent twice when the POST ends before the cancellation", async () => {
      const { app, id, body, reply } = await inFlight();
      let confirm: () => void = () => undefined;
      onCancel = (key) => new Promise((resolve) => (confirm = () => resolve(cancelled(key))));
      await app.outbox.cancel(id);
      reply(accept(body));
      await advance(3_000);
      expect(app.card(1)?.phase).toBe("cancelling");
      expect(cancels()).toHaveLength(1);
      confirm();
      await until(() => app.view().queued.length === 0);
      await advance(3_000);
      expect(app.events).toEqual(["ticket 1", "cancelled 1 101"]);
      expect(cancels()).toHaveLength(1);
    });

    it("announces once when the POST says REQUEST_CANCELLED before the cancellation answers", async () => {
      const { app, id, reply } = await inFlight();
      let fail: () => void = () => undefined;
      onCancel = () => new Promise((resolve) => (fail = () => resolve(down())));
      await app.outbox.cancel(id);
      reply(apiError(409, "REQUEST_CANCELLED"));
      await until(() => app.events.length > 0);
      fail(); // Réponse perdue côté serveur, mais l'annulation est prouvée.
      await advance(5_000);
      expect(app.events).toEqual(["cancelled 1 local"]);
      expect(cancels()).toHaveLength(1);
      expect(await stored()).toEqual([]);
    });

    it.each<[string, () => Answer]>([
      ["a network error", offline],
      ["a 503", down],
    ])("stays stored after %s, and is retried once the POST ends", async (_case, failure) => {
      const { app, id, reply } = await inFlight();
      onCancel = failure;
      await app.outbox.cancel(id);
      await until(() => cancels().length === 1);
      await idle();
      expect(app.card(1)?.phase).toBe("cancelling");
      expect(await stored()).toMatchObject([{ id, cancelling: true }]);
      onCancel = cancelled;
      reply(offline());
      await advance(3_000);
      expect(app.events).toEqual(["cancelled 1 local"]);
      expect(cancels()).toHaveLength(2);
      expect(posts()).toHaveLength(1);
      expect(await stored()).toEqual([]);
    });

    it("is retried when it fails after the queue has emptied", async () => {
      const { app, id, body, reply } = await inFlight();
      let fail: () => void = () => undefined;
      onCancel = () => new Promise((resolve) => (fail = () => resolve(down())));
      await app.outbox.cancel(id);
      reply(accept(body));
      await advance(3_000); // La passe est finie, plus aucun essai prévu.
      expect(cancels()).toHaveLength(1);
      onCancel = cancelled;
      fail();
      await advance(3_000);
      expect(app.events).toEqual(["ticket 1", "cancelled 1 101"]);
      expect(cancels()).toHaveLength(2);
    });

    it("is retried by the next instance when the first one stopped meanwhile", async () => {
      const { app, id, reply } = await inFlight();
      let fail: () => void = () => undefined;
      onCancel = () => new Promise((resolve) => (fail = () => resolve(down())));
      await app.outbox.cancel(id);
      app.outbox.stop();
      // Même graphe de modules : nouveau jeton, pas un rechargement.
      const { startOutbox } = await import("@/lib/outbox");
      const events: string[] = [];
      const next = startOutbox({
        owner: "1:1",
        onChange: () => undefined,
        onDelivered: () => events.push("sent"),
        onFailed: () => events.push("failed"),
        onCancelled: () => events.push("cancelled"),
        onTicket: () => undefined,
        onTaken: () => events.push("taken"),
        onUnconfirmed: () => events.push("unconfirmed"),
        onSettled: () => undefined,
      });
      stopAll.push(next.stop);
      reply(offline()); // Libère la file : la nouvelle passe saute l'annulation en vol.
      await idle();
      expect(cancels()).toHaveLength(1);
      onCancel = cancelled;
      fail();
      await advance(3_000);
      expect(cancels()).toHaveLength(2);
      expect(events).toEqual(["cancelled"]);
      expect(await stored()).toEqual([]);
    });

    it("closes when a runner was faster, whatever the POST says later", async () => {
      const { app, id, body, reply } = await inFlight();
      const answer = accept(body);
      onCancel = () => claimed("FOUND");
      await app.outbox.cancel(id);
      await until(() => app.events.length > 0);
      reply(answer);
      await advance(3_000);
      expect(app.events).toEqual(["taken 1 FOUND"]);
      expect(app.view()).toEqual({ queued: [], failed: [] });
      expect(cancels()).toHaveLength(1);
    });

    it("gives up visibly on another refusal, and Retry does not wait either", async () => {
      const { app, id } = await inFlight();
      onCancel = () => apiError(403, "FORBIDDEN");
      await app.outbox.cancel(id);
      await until(() => app.card(1)?.phase === "unconfirmed");
      expect(app.events).toEqual(["unconfirmed 1"]);
      onCancel = cancelled;
      await app.outbox.resend(id);
      await until(() => app.events.length === 2);
      expect(app.events[1]).toBe("cancelled 1 local");
    });

    it("is kept, not sent, once another member has signed in", async () => {
      const { app, id } = await inFlight();
      const { saveSession } = await import("@/lib/session");
      const { makeStaff, TOKEN } = await import("./fixtures");
      saveSession({ token: TOKEN, expiresAt: "", staff: makeStaff({ id: 2 }) });
      await app.outbox.cancel(id);
      await idle();
      expect(cancels()).toEqual([]);
      expect(await stored()).toMatchObject([{ id, cancelling: true }]);
    });

    it.each([
      ["is held while the device is offline", false],
      ["is sent although the browser says offline, once the network is proven", true],
    ])("%s", async (_case, isProven) => {
      const { app, id } = await inFlight();
      setOnLine(false);
      if (isProven) app.outbox.trustNetwork();
      await app.outbox.cancel(id);
      await idle();
      expect(cancels()).toEqual(isProven ? [path(id)] : []);
      if (!isProven) expect(await stored()).toMatchObject([{ id, cancelling: true }]);
    });
  });

  it("never sends the creation once cancelled, at any point of the first send", async () => {
    // « Annuler » touché après n tours de boucle : avant, pendant ou après l'écriture du drapeau.
    for (let turns = 0; turns < 25; turns += 1) {
      const app = await open();
      calls = [];
      const variant = turns + 1;
      void app.send(variant);
      await until(() => app.card(variant) !== undefined || posts().length > 0);
      const id = app.id(variant) || String(posts()[0]?.body.clientRequestId);
      for (let i = 0; i < turns; i += 1) await turn();
      const before = posts().length;
      await app.outbox.cancel(id);
      await until(() => app.events.some((x) => x.startsWith(`cancelled ${variant} `)));
      await idle();
      expect(posts()).toHaveLength(before);
      expect(tickets.get(id)?.status ?? "CANCELLED").toBe("CANCELLED");
      expect(app.view()).toEqual({ queued: [], failed: [] });
      app.outbox.stop();
    }
  });

  it("does not let another tab send a request cancelled here", async () => {
    setOnLine(false);
    const here = await open();
    await here.send(1);
    const other = await open();
    await until(() => other.card(1) !== undefined);
    await here.outbox.cancel(here.id(1));
    setOnLine(true);
    online();
    other.outbox.flush();
    await idle();
    expect(posts()).toEqual([]);
  });

  describe("when another tab writes the cancellation, without a word to this one", () => {
    async function cancelElsewhere(item: OutboxItem) {
      const store = await import("@/lib/outboxStore");
      await store.updateQueued(item, (x) => ({
        ...x,
        cancelling: true,
        cancelRequestedAt: new Date().toISOString(),
      }));
    }

    it.each([
      ["succeeds", accept, "cancelled 1 101"],
      ["fails", down, "cancelled 1 local"],
    ])("sends it right after a POST that %s", async (_case, answer, event) => {
      let reply: () => void = () => undefined;
      onCreate = (body) => new Promise((resolve) => (reply = () => resolve(answer(body))));
      const app = await open();
      void app.send(1);
      await until(() => posts().length === 1);
      await cancelElsewhere(app.card(1) as OutboxItem);
      reply();
      await until(() => cancels().length === 1); // Sans avancer l'horloge.
      await until(() => app.events.at(-1) === event);
      expect(posts()).toHaveLength(1);
    });

    it.each<[string, (body: CreateTicketRequest) => Answer]>([
      ["a late 201", (body) => json(201, { ...ticketOf(body), status: "PENDING" })],
      ["a refusal", () => apiError(409, "VARIANT_OUT_OF_STOCK")],
    ])("stays silent on %s once that tab has settled it", async (_case, answer) => {
      let reply: () => void = () => undefined;
      onCreate = (body) => new Promise((resolve) => (reply = () => resolve(answer(body))));
      const app = await open();
      void app.send(1);
      await until(() => posts().length === 1);
      const item = app.card(1) as OutboxItem;
      await cancelElsewhere(item);
      const channel = new BroadcastChannel("store-runner:outbox");
      channel.postMessage("1:1");
      await until(() => app.card(1)?.phase === "cancelling");
      const store = await import("@/lib/outboxStore");
      await store.removeFromOutbox(item.id);
      channel.close();
      reply();
      await advance(3_000);
      expect(app.events).toEqual([]);
      expect(app.view()).toEqual({ queued: [], failed: [] });
      expect(await store.readOutbox("1:1")).toMatchObject({ queued: [], failed: [] });
    });

    it("does not lose it when the ticket arrives", async () => {
      onCreate = (body) => {
        accept(body);
        return offline();
      };
      const app = await open();
      await app.send(1);
      await cancelElsewhere(app.card(1) as OutboxItem);
      app.outbox.observe([...tickets.values()]);
      await advance(3_000);
      expect(app.events).toEqual(["cancelled 1 101"]);
      expect(posts()).toHaveLength(1);
    });
  });

  describe("from another tab, while this one has the POST in flight", () => {
    /** Un seul verrou pour les deux onglets, comme le navigateur. */
    function shareLock() {
      let tail: Promise<unknown> = Promise.resolve();
      const lock = { held: 0, waiting: 0 };
      const request = (_name: string, _options: unknown, task: () => Promise<unknown>) => {
        lock.waiting += 1;
        const run = tail.then(async () => {
          lock.waiting -= 1;
          lock.held += 1;
          try {
            return await task();
          } finally {
            lock.held -= 1;
          }
        });
        tail = run.catch(() => undefined);
        return run;
      };
      Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
      return lock;
    }
    afterEach(() => void Reflect.deleteProperty(navigator, "locks"));

    const stored = async () => {
      const { queued, failed } = await (await import("@/lib/outboxStore")).readOutbox("1:1");
      return [...queued, ...failed];
    };

    /** A envoie, son POST reste en vol sous le verrou ; B, modules séparés, attend ce verrou. */
    async function twoTabs() {
      const lock = shareLock();
      let reply: (answer: Answer) => void = () => undefined;
      onCreate = () => new Promise((resolve) => (reply = resolve));
      const a = await open();
      const sent = a.send(1);
      await until(() => posts().length === 1);
      const b = await open();
      await until(() => b.card(1) !== undefined && lock.waiting === 1);
      expect(lock.held).toBe(1);
      const body = posts()[0]?.body as unknown as CreateTicketRequest;
      return { a, b, sent, lock, body, id: a.id(1), reply: (x: Answer) => reply(x) };
    }

    async function expectSettled({ a, b, sent, id }: Awaited<ReturnType<typeof twoTabs>>) {
      expect(await sent).toBe("cancelled");
      await advance(20_000); // Rien ne réapparaît, rien ne repart.
      expect(a.view()).toEqual({ queued: [], failed: [] });
      expect(b.view()).toEqual({ queued: [], failed: [] });
      expect(await stored()).toEqual([]);
      expect(a.events).toEqual([]); // Ni envoi, ni échec : B a tout annoncé.
      expect(posts()).toHaveLength(1);
      expect(cancels()).toEqual([`/tickets/by-client-request/${id}/cancel`]);
    }

    it.each<[string, boolean, (body: CreateTicketRequest) => Answer, string]>([
      ["409 REQUEST_CANCELLED", false, accept, "cancelled 1 local"],
      ["a late 201, the creation having won", true, accept, "cancelled 1 101"],
    ])("goes out at once; both tabs end empty after %s", async (_case, isCreated, answer, event) => {
      const tabs = await twoTabs();
      const { a, b, lock, body, id, reply } = tabs;
      // Création gagnante : ticket déjà créé, réponse encore en route.
      const late = isCreated ? answer(body) : null;
      await b.outbox.cancel(id);
      await until(() => b.events.length > 0); // Sans avancer l'horloge.
      expect(b.events).toEqual([event]);
      expect(cancels()).toHaveLength(1);
      expect(lock).toEqual({ held: 1, waiting: 1 }); // POST de A toujours en vol.
      await until(() => a.view().queued.length === 0);

      reply(late ?? answer(body));
      await expectSettled(tabs);
      expect(b.events).toEqual([event]);
      expect(lock).toEqual({ held: 0, waiting: 0 });
    });

    it.each<[string, () => Answer]>([
      ["another refusal", () => apiError(409, "VARIANT_OUT_OF_STOCK")],
      ["a 503", down],
      ["a network error", offline],
    ])("stays silent when the POST then gets %s", async (_case, answer) => {
      const tabs = await twoTabs();
      await tabs.b.outbox.cancel(tabs.id);
      await until(() => tabs.b.events.length > 0);
      tabs.reply(answer());
      await expectSettled(tabs);
      expect(tabs.b.events).toEqual(["cancelled 1 local"]);
    });

    it("stays silent when the CANCELLED ticket arrives before the response", async () => {
      const tabs = await twoTabs();
      const { a, b, body, id, reply } = tabs;
      const late = accept(body);
      await b.outbox.cancel(id);
      await until(() => b.events.length > 0);
      a.outbox.observe([...tickets.values()]);
      await idle();
      reply(late);
      await expectSettled(tabs);
      expect(b.events).toEqual(["cancelled 1 101"]);
    });

    it("does not report as sent a request cancelled before its POST", async () => {
      const { a, b, body, reply } = await twoTabs();
      const next = a.send(2);
      await until(() => b.card(2) !== undefined);
      await b.outbox.cancel(b.id(2));
      expect(await next).toBe("cancelled");
      onCreate = accept;
      reply(accept(body));
      await advance(3_000);
      expect(variants()).toEqual([1]);
      expect(a.events).toEqual(["sent 1"]);
      expect(b.events).toEqual(["cancelled 2 local"]);
      expect(cancels()).toEqual([]);
      expect(await stored()).toEqual([]);
    });
  });

  it("cancels on the server when the tap lands just after delivery", async () => {
    const app = await open();
    let release: () => void = () => undefined;
    onCreate = (body) =>
      new Promise((resolve) => (release = () => resolve(accept(body))));
    const sent = app.send(1);
    await until(() => posts().length === 1);
    const id = app.id(1);
    release();
    expect(await sent).toBe("sent");
    await app.outbox.cancel(id);
    await until(() => app.events.includes("cancelled 1 101"));
    expect(posts()).toHaveLength(1);
  });

  it("is silent when the server says that the request was already cancelled", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    cancelledKeys.add(app.id(1));
    onCreate = accept;
    online();
    await until(() => app.view().queued.length === 0);
    await idle();
    expect(app.events).toEqual([]);
    expect(app.view()).toEqual({ queued: [], failed: [] });
    await advance(20_000);
    expect(posts()).toHaveLength(2);
  });
});

describe("a ticket with the same key arrives", () => {
  /** Demande créée sur le serveur, réponse perdue. */
  async function lost() {
    onCreate = (body) => {
      accept(body);
      return offline();
    };
    const app = await open();
    await app.send(1);
    return { app, id: app.id(1), ticket: tickets.get(app.id(1)) as Ticket };
  }

  it("removes the waiting request, once, and never replays it", async () => {
    const { app, ticket } = await lost();
    app.outbox.observe([{ ...ticket, clientRequestId: app.id(1).toUpperCase() }]);
    app.outbox.observe([ticket]);
    await until(() => app.view().queued.length === 0);
    await advance(20_000);
    expect(app.events).toEqual(["sent 1"]);
    expect(posts()).toHaveLength(1);
  });

  it("removes an expired request, even if the ticket came before the queue was read", async () => {
    let { app } = await lost();
    const [ticket] = tickets.values();
    app.outbox.stop();
    vi.setSystemTime(START + 31 * MINUTE);
    app = await open();
    app.outbox.observe([ticket as Ticket]);
    await until(() => app.events.length > 0);
    expect(app.events).toEqual(["sent 1"]);
    expect(app.view().queued).toEqual([]);
  });

  it("announces the delivery once when the event beats the response", async () => {
    let reply: () => void = () => undefined;
    onCreate = (body) => {
      const answer = accept(body);
      return new Promise((resolve) => (reply = () => resolve(answer)));
    };
    const app = await open();
    const sent = app.send(1);
    await until(() => posts().length === 1);
    app.outbox.observe([...tickets.values()]);
    expect(await sent).toBe("sent");
    reply();
    await idle();
    expect(app.events).toEqual(["sent 1"]);
  });

  it("keeps an unconfirmed cancellation, until the ticket is CANCELLED", async () => {
    const { app, id, ticket } = await lost();
    onCancel = down;
    await app.outbox.cancel(id);
    await until(() => cancels().length === 1);
    app.outbox.observe([ticket]);
    await idle();
    expect(app.card(1)?.phase).toBe("cancelling");
    await advance(2_000);
    expect(cancels().length).toBeGreaterThan(1);

    app.outbox.observe([{ ...ticket, status: "CANCELLED" }]);
    app.outbox.observe([ticket]); // Message tardif.
    await until(() => app.view().queued.length === 0);
    const tried = cancels().length;
    await advance(20_000);
    expect(app.events).toEqual(["cancelled 1 101"]);
    expect(cancels()).toHaveLength(tried);
    expect(posts()).toHaveLength(1);
  });

  it("cancels a displayed ticket by its key, durably", async () => {
    let app = await open();
    await app.send(1);
    const [ticket] = tickets.values();
    onCancel = offline;
    const item = { productName: "Air Max 90", size: "1", color: "Noir" };
    await app.outbox.cancelDelivered(ticket as Ticket, item);
    await app.outbox.cancelDelivered(ticket as Ticket, item);
    expect(app.view().queued).toHaveLength(1);
    app.outbox.stop();
    app = await open();
    await until(() => app.card(1)?.phase === "cancelling");
    onCancel = cancelled;
    online();
    await until(() => app.events.length > 0);
    expect(app.events).toEqual(["cancelled 1 101"]);
    expect(posts()).toHaveLength(1);
  });
});

describe("expiry", () => {
  it("expires at 30 minutes while idle, is not sent, and is resent on demand", async () => {
    setOnLine(false);
    const app = await open();
    await app.send(1);
    await advance(30 * MINUTE - 1);
    expect(app.card(1)?.phase).toBe("waiting");
    await advance(1);
    expect(app.card(1)?.phase).toBe("expired");
    const { id, createdAt } = app.card(1) as OutboxItem;

    setOnLine(true);
    online();
    expect(await app.send(2)).toBe("sent"); // Ne bloque pas les autres.
    expect(variants()).toEqual([2]);

    onCreate = offline;
    await app.outbox.resend(id);
    await until(() => app.card(1)?.reason === "network" && app.card(1)?.phase === "waiting");
    expect(posts().at(-1)?.body.clientRequestId).toBe(id);
    expect(app.card(1)?.createdAt).toBe(createdAt);
    await advance(29 * MINUTE);
    expect(app.card(1)?.phase).toBe("waiting");
    onCreate = accept;
    await advance(10_000);
    expect(app.events).toEqual(["sent 2", "sent 1"]);
  });

  it("does not send an old request at startup; Remove cancels its possible ticket", async () => {
    onCreate = (body) => {
      accept(body);
      return offline();
    };
    let app = await open();
    await app.send(1);
    app.outbox.stop();
    calls = [];
    onCreate = accept;
    vi.setSystemTime(START + 31 * MINUTE);
    app = await open();
    await until(() => app.card(1)?.phase === "expired");
    await idle();
    expect(calls).toEqual([]);
    await app.outbox.cancel(app.card(1)?.id ?? "");
    await until(() => app.events.length > 0);
    expect(app.events).toEqual(["cancelled 1 101"]);
  });
});

describe("storage", () => {
  const item: OutboxItem = {
    id: "a",
    owner: "1:1",
    order: 1,
    createdAt: new Date(START).toISOString(),
    body: {
      clientRequestId: "a",
      storeId: 1,
      requestedVariantId: 1,
      associateName: "Camille",
      zoneLabel: "Femme",
    },
    item: { productName: "Air Max 90", size: "1", color: "Noir" },
  };

  it("keeps both flags under concurrent writes, and never recreates a deleted row", async () => {
    const store = await import("@/lib/outboxStore");
    await store.putQueued({ ...item, attempted: false });
    await Promise.all([
      store.updateQueued(item, (x) => ({ ...x, attempted: true })),
      store.updateQueued(item, (x) => ({ ...x, cancelling: true })),
    ]);
    expect((await store.readOutbox("1:1")).queued[0]).toMatchObject({
      attempted: true,
      cancelling: true,
    });
    await store.removeFromOutbox("a");
    const late = await store.updateQueued(item, (x) => ({ ...x, reason: "server" }));
    expect(late).toEqual({ before: null, after: null });
    expect((await store.readOutbox("1:1")).queued).toEqual([]);
  });

  it("treats a request from the previous version as already attempted", async () => {
    const store = await import("@/lib/outboxStore");
    await store.putQueued(item);
    setOnLine(false);
    const app = await open();
    await until(() => app.card(1) !== undefined);
    await app.outbox.cancel("a");
    expect(app.card(1)?.phase).toBe("cancelling");
    setOnLine(true);
    online();
    await until(() => app.events.length > 0);
    expect(app.events).toEqual(["cancelled 1 local"]);
    expect(posts()).toEqual([]);
  });

  it("gives a cancellation from the previous version its full delay", async () => {
    const store = await import("@/lib/outboxStore");
    await store.putQueued({ ...item, attempted: true, cancelling: true, serverFailures: 9 });
    vi.setSystemTime(START + 45 * MINUTE);
    onCancel = down;
    const app = await open();
    await until(() => cancels().length === 1);
    expect(app.card(1)?.phase).toBe("cancelling");
    app.outbox.stop();
    vi.setSystemTime(START + 76 * MINUTE);
    const later = await open();
    await until(() => later.card(1)?.phase === "unconfirmed");
    expect(posts()).toEqual([]);
  });

  it("does not turn a cancelled request into a failure", async () => {
    const store = await import("@/lib/outboxStore");
    await store.putQueued({ ...item, attempted: true, cancelling: true });
    expect(await store.moveToFailed(item, "VARIANT_OUT_OF_STOCK")).toBe(false);
    const { queued, failed } = await store.readOutbox("1:1");
    expect(queued[0]?.cancelling).toBe(true);
    expect(failed).toEqual([]);
  });
});
