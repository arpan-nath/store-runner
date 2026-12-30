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
let onCancel: (ticketId: number) => Answer | Promise<Answer>;
let onHealth: () => Answer | Promise<Answer>;
let tickets: Map<string, Ticket>;
let stopAll: (() => void)[] = [];

/** Serveur idempotent : un ticket par `clientRequestId`. */
function accept(body: CreateTicketRequest): Response {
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
  } as Ticket;
  tickets.set(body.clientRequestId, ticket);
  return json(201, ticket);
}

const cancelled = (ticketId: number) => {
  const ticket = [...tickets.values()].find((x) => x.id === ticketId);
  return json(200, { ...ticket, status: "CANCELLED" });
};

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
    onTaken: (item, ticket) => events.push(`taken ${item.body.requestedVariantId} ${ticket.id}`),
    onSettled: () => undefined,
  });
  stopAll.push(outbox.stop);
  const send = (variant: number) =>
    outbox.send(
      { storeId: 1, requestedVariantId: variant, associateName: "Camille", zoneLabel: "Femme" },
      { productName: "Air Max 90", size: String(variant), color: "Noir" },
    );
  const card = (variant: number) =>
    view.queued.find((x) => x.body.requestedVariantId === variant);
  return { outbox, events, failures, send, signIn, card, view: () => view };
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
  onCreate = accept;
  onCancel = cancelled;
  onHealth = offline;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
    calls.push({ path, body });
    const id = /^\/tickets\/(\d+)\/cancel$/.exec(path)?.[1];
    const answer = await (path === "/health"
      ? onHealth()
      : id
        ? onCancel(Number(id))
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
      await app.outbox.cancel(app.card(1)?.id ?? "");
      await until(() => app.card(1)?.serverFailures === 1);
      expect(app.card(1)?.phase).toBe("cancelling");
      await advance(7_000); // 2 + 4 s
      expect(app.card(1)?.serverFailures).toBeGreaterThanOrEqual(3);
      expect(await app.send(2)).toBe("sent");
      onCancel = cancelled;
      await advance(10_000);
      expect(app.events).toEqual(["sent 2", "cancelled 1 101"]);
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
    "keeps the intent across a reload, then replays and cancels (%s)",
    async (where) => {
      if (where === "localStorage") vi.stubGlobal("indexedDB", undefined);
      // Réponse perdue : le ticket existe, le téléphone ne le sait pas.
      onCreate = (body) => {
        accept(body);
        return offline();
      };
      let app = await open();
      await app.send(1);
      setOnLine(false);
      await app.outbox.cancel(app.card(1)?.id ?? "");
      expect(app.card(1)?.phase).toBe("cancelling");
      expect(cancels()).toEqual([]);
      app.outbox.stop();

      // Une annulation n'expire pas.
      vi.setSystemTime(START + 45 * MINUTE);
      app = await open();
      await until(() => app.card(1)?.phase === "cancelling");
      onCreate = accept;
      setOnLine(true);
      online();
      await until(() => app.events.length > 0);
      expect(app.events).toEqual(["cancelled 1 101"]);
      expect(cancels()).toEqual(["/tickets/101/cancel"]);
      expect(calls.at(-1)?.body).toEqual({ associateName: "Camille" });
      expect(posts()).toHaveLength(2);
      expect(posts()[1]?.body).toEqual(posts()[0]?.body);
      expect(tickets.size).toBe(1);
      await until(() => app.view().queued.length === 0);
    },
  );

  it("retries /cancel after a transient failure, and keeps the intent on a 401", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    onCreate = accept;
    onCancel = down;
    await app.outbox.cancel(app.card(1)?.id ?? "");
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
    expect(app.events).toEqual(["cancelled 1 101"]);
  });

  it("removes the request when the replay proves that no ticket exists", async () => {
    onCreate = offline;
    const app = await open();
    await app.send(1);
    onCreate = () => apiError(409, "VARIANT_OUT_OF_STOCK");
    await app.outbox.cancel(app.card(1)?.id ?? "");
    await until(() => app.events.length > 0);
    await idle();
    expect(app.events).toEqual(["cancelled 1 local"]);
    expect(app.view()).toEqual({ queued: [], failed: [] });
    expect(cancels()).toEqual([]);
  });

  it.each([
    ["the key was reused", () => apiError(409, "IDEMPOTENCY_KEY_REUSED"), cancelled],
    ["the role changed", () => apiError(403, "FORBIDDEN"), cancelled],
    ["/cancel is refused", accept, () => apiError(404, "TICKET_NOT_FOUND")],
  ])("keeps a durable failure when %s", async (_case, create, cancel) => {
    onCreate = offline;
    let app = await open();
    await app.send(1);
    onCreate = create;
    onCancel = cancel;
    await app.outbox.cancel(app.card(1)?.id ?? "");
    await until(() => app.failures.length === 1);
    app.outbox.stop();
    app = await open();
    await until(() => app.view().failed.length === 1);
    expect(app.view().failed[0]?.cancelling).toBe(true);
    expect(app.view().queued).toEqual([]);
  });

  it("returns the ticket when the tap lands just after delivery", async () => {
    const app = await open();
    let release: () => void = () => undefined;
    onCreate = (body) =>
      new Promise((resolve) => (release = () => resolve(accept(body))));
    const sent = app.send(1);
    await until(() => posts().length === 1);
    const id = app.card(1)?.id ?? "";
    release();
    expect(await sent).toBe("sent");
    expect(await app.outbox.cancel(id)).toMatchObject({ id: 101 });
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
    expect(app.events).toEqual(["cancelled 1 101"]);
  });
});
