import { act, cleanup, configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateTicketRequest, StaffProfile, Ticket } from "@/types/api";
import { navigation } from "./navigation";

vi.mock("@/lib/ws");
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ApiClientError: actual.ApiClientError,
    isUnauthorized: actual.isUnauthorized,
    getMe: vi.fn(),
    // Sonde hors ligne : sans réponse, pour ne pas lever l'attente à la place du test.
    getHealth: () => Promise.reject(new TypeError("Failed to fetch")),
    getProducts: vi.fn(),
    getTickets: vi.fn(),
    getStores: vi.fn(),
    createTicket: vi.fn(),
    cancelTicket: vi.fn(),
    cancelByClientRequest: vi.fn(),
  };
});

const WAITING = "En attente de réseau";
const SERVER_DOWN = "Serveur indisponible, nouvel essai…";
const SENT = /envoyée au runner/;
const UNSENT_NOTICE = /demandes non envoyées sont conservées/;

/** Nouveau graphe de modules : même effet qu'un rechargement de l'app (mémoire perdue). */
async function loadApp() {
  vi.resetModules();
  // D'abord seul : importé en parallèle, le module simulé peut céder la place au vrai.
  const api = await import("@/lib/api");
  const [harness, fixtures, session, storage, floor, home, login] = await Promise.all([
    import("./harness"),
    import("./fixtures"),
    import("@/lib/session"),
    import("@/lib/storage"),
    import("@/components/FloorView"),
    import("@/components/HomeView"),
    import("@/components/LoginView"),
  ]);
  // `resetModules` garde les modules simulés, avec leurs appels passés.
  vi.mocked(api.createTicket).mockReset();
  vi.mocked(api.cancelTicket).mockReset();
  vi.mocked(api.cancelByClientRequest).mockReset();
  vi.mocked(api.getStores).mockResolvedValue({ items: [] });
  return {
    ...fixtures,
    ...session,
    ...storage,
    createTicket: vi.mocked(api.createTicket),
    cancelTicket: vi.mocked(api.cancelTicket),
    cancelByKey: vi.mocked(api.cancelByClientRequest),
    getProducts: vi.mocked(api.getProducts),
    getTickets: vi.mocked(api.getTickets),
    offline: () => fixtures.apiError(0, "NETWORK_ERROR"),
    renderFloor: (options: { staff?: StaffProfile; empty?: boolean } = {}) =>
      harness.renderApp(<floor.FloorView />, {
        products: options.empty ? [] : [fixtures.makeProduct()],
        staff: options.staff ?? fixtures.makeStaff(),
      }),
    renderHome: () => harness.renderApp(<home.HomeView />, { staff: fixtures.makeStaff() }),
    renderLogin: () => harness.renderApp(<login.LoginView />, { staff: null }),
  };
}
type App = Awaited<ReturnType<typeof loadApp>>;

/** Serveur idempotent : un ticket par `clientRequestId`. */
function fakeServer(app: App) {
  const tickets = new Map<string, Ticket>();
  return {
    tickets,
    reply: async (body: CreateTicketRequest) => {
      const known = tickets.get(body.clientRequestId);
      if (known) return known;
      const n = tickets.size + 1;
      const ticket = app.makeTicket({
        id: 200 + n,
        ticketNumber: n,
        requestedVariantId: body.requestedVariantId,
        clientRequestId: body.clientRequestId,
      });
      tickets.set(body.clientRequestId, ticket);
      return ticket;
    },
  };
}

interface Row {
  id: string;
  body: CreateTicketRequest;
}

async function rows(store: "queue" | "failed"): Promise<Row[]> {
  const known = await indexedDB.databases();
  if (!known.some((db) => db.name === "store-runner-outbox")) return [];
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("store-runner-outbox");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction(store).objectStore(store).getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        open.result.close();
        resolve(all.result as Row[]);
      };
    };
  });
}

const tap = async (size = "8") =>
  userEvent.click(
    await screen.findByRole("button", { name: new RegExp(`Demander .* taille ${size},`) }),
  );
const goOnline = () => act(async () => void window.dispatchEvent(new Event("online")));
const settle = (ms = 50) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const queueIsEmpty = () => waitFor(async () => expect(await rows("queue")).toEqual([]));
const requests = () => within(screen.getByRole("region", { name: /^(Demandes en cours|Active requests)$/ }));

/** Repousse la relance automatique hors de portée du test. */
function holdBackoff() {
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms = 0, ...rest: []) =>
    real(fn, fn.name === "flush" ? 1e8 : ms, ...rest)) as typeof setTimeout);
}

let app: App;

beforeAll(() => configure({ reactStrictMode: true }));
afterAll(() => configure({ reactStrictMode: false }));
beforeEach(async () => {
  app = await loadApp();
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
});

describe("offline send", () => {
  it("keeps the request, then sends it once when several triggers fire together", async () => {
    holdBackoff();
    const server = fakeServer(app);
    app.createTicket.mockRejectedValue(app.offline());
    const { socket } = await app.renderFloor();
    await tap();

    expect(await screen.findByText(WAITING)).toBeInTheDocument();
    expect(screen.getByText(/Demande enregistrée/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Demander .* taille 8,/ })).toHaveTextContent(
      "Enregistré",
    );
    expect(requests().getByText("Air Max 90")).toBeInTheDocument();
    expect(requests().getByText("Taille 8, Noir")).toBeInTheDocument();
    expect(requests().getByText("Femme")).toBeInTheDocument();
    expect(requests().queryByText("Aucune demande en cours.")).not.toBeInTheDocument();
    expect(
      requests().getByRole("button", { name: "Annuler la demande : Air Max 90, taille 8, Noir" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(SENT)).not.toBeInTheDocument();
    expect(await rows("queue")).toHaveLength(1);

    app.createTicket.mockReset().mockImplementation(server.reply);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      socket.onStatus("connected");
    });
    expect(await screen.findByText("Demande #001 envoyée au runner")).toBeInTheDocument();
    await queueIsEmpty();
    await settle();
    expect(app.createTicket).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("#001")).toHaveLength(1);
    expect(screen.queryByText(WAITING)).not.toBeInTheDocument();
  });

  it("shows a neutral state during the first attempt", async () => {
    let fail: (error: Error) => void = () => undefined;
    app.createTicket.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    holdBackoff();
    await app.renderFloor();
    await tap();
    expect(await requests().findByText("Envoi…")).toBeInTheDocument();
    expect(screen.queryByText(WAITING)).not.toBeInTheDocument();
    await waitFor(() => expect(app.createTicket).toHaveBeenCalled());
    await act(async () => fail(app.offline()));
    expect(await screen.findByText(WAITING)).toBeInTheDocument();
  });

  it.each([
    ["the socket reconnects", "socket"],
    ["the page becomes visible", "visible"],
  ])("resends when %s", async (_case, trigger) => {
    holdBackoff();
    app.createTicket.mockRejectedValueOnce(app.offline()).mockResolvedValue(app.makeTicket());
    const { socket } = await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    await act(async () => {
      if (trigger === "socket") socket.onStatus("connected");
      else document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText(SENT)).toBeInTheDocument();
  });

  it("sends every queued request, in order, including one added during a flush", async () => {
    holdBackoff();
    const server = fakeServer(app);
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap("8");
    await screen.findByText(WAITING);
    await tap("7.5");
    await waitFor(() => expect(screen.getAllByText(WAITING)).toHaveLength(2));
    await settle(1600); // Fin du verrou anti double tap.

    app.createTicket.mockReset();
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    app.createTicket.mockImplementation(async (body) => {
      await gate;
      return server.reply(body);
    });
    await goOnline();
    await waitFor(() => expect(app.createTicket).toHaveBeenCalledTimes(1));
    await tap("8");
    await waitFor(async () => expect(await rows("queue")).toHaveLength(3));
    release();

    await queueIsEmpty();
    expect(app.createTicket.mock.calls.map(([body]) => body.requestedVariantId)).toEqual([
      42, 43, 42,
    ]);
    expect(server.tickets.size).toBe(3);
    for (const number of ["#001", "#002", "#003"]) {
      expect(await screen.findByText(number)).toBeInTheDocument();
    }
  });

  it("scrolls the list back to the start only when a queued request appears", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap("8");
    await screen.findByText(WAITING);
    const list = requests().getByRole("list");

    list.scrollLeft = 120;
    await goOnline(); // Nouvel essai : la carte change d'état, sans nouvelle demande.
    await waitFor(() => expect(app.createTicket).toHaveBeenCalledTimes(2));
    await screen.findByText(WAITING);
    expect(list.scrollLeft).toBe(120);

    await tap("7.5");
    await waitFor(() => expect(screen.getAllByText(WAITING)).toHaveLength(2));
    expect(list.scrollLeft).toBe(0);
  });

  it("labels a waiting request in English", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    act(() => app.saveProfile({ locale: "en" }));
    await userEvent.click(await screen.findByRole("button", { name: /Request .* size 8,/ }));
    expect(await screen.findByText("Waiting for network")).toBeInTheDocument();
  });
});

describe("retries", () => {
  it("stores the request before the first send and replays the same body", async () => {
    holdBackoff();
    const server = fakeServer(app);
    const stored: Row[][] = [];
    // La première réponse se perd après création du ticket.
    app.createTicket.mockImplementationOnce(async (body) => {
      stored.push(await rows("queue"));
      await server.reply(body);
      throw app.offline();
    });
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    app.createTicket.mockImplementation(server.reply);
    await goOnline();
    expect(await screen.findByText("Demande #001 envoyée au runner")).toBeInTheDocument();

    const [first, second] = app.createTicket.mock.calls.map(([body]) => body);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first).toEqual({
      storeId: 1,
      requestedVariantId: 42,
      associateName: "Camille",
      zoneLabel: "Femme",
      clientRequestId: expect.any(String),
    });
    expect(stored).toEqual([[expect.objectContaining({ id: first?.clientRequestId, body: first })]]);
    expect(JSON.stringify(stored)).not.toContain(app.TOKEN);
    expect(server.tickets.size).toBe(1);
  });

  it.each([
    ["503", () => app.apiError(503, "INTERNAL_ERROR")],
    ["408", () => app.apiError(408, "INTERNAL_ERROR")],
    ["429", () => app.apiError(429, "RATE_LIMITED")],
    ["an unexpected exception", () => new TypeError("boom")],
  ])("retries on its own after %s", async (_case, error) => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    app.createTicket.mockRejectedValueOnce(error()).mockResolvedValue(app.makeTicket());
    await app.renderFloor();
    await tap();
    expect(await screen.findByText(SERVER_DOWN)).toBeInTheDocument();
    expect(await screen.findByText(SENT, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(app.createTicket).toHaveBeenCalledTimes(2);
    await queueIsEmpty();
  });

  it("keeps the request when a 2xx body is not a ticket", async () => {
    holdBackoff();
    app.createTicket.mockResolvedValueOnce({} as Ticket).mockResolvedValue(app.makeTicket());
    await app.renderFloor();
    await tap();
    expect(await screen.findByText(SERVER_DOWN)).toBeInTheDocument();
    await goOnline();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
  });

  it("closes the request when the replay returns a finished ticket", async () => {
    app.createTicket.mockResolvedValue(app.makeTicket({ status: "COMPLETED" }));
    await app.renderFloor();
    await tap();
    expect(
      await screen.findByText("Demande #017 (Air Max 90, taille 8, Noir) : Livré"),
    ).toBeInTheDocument();
    expect(screen.queryByText(SENT)).not.toBeInTheDocument();
    await queueIsEmpty();
    expect(screen.queryByText("#017")).not.toBeInTheDocument();
    expect(screen.getByText("Aucune demande en cours.")).toBeInTheDocument();
  });

  it.each([
    ["CANCELLED", "Annulé", "Cancelled", "bg-blue-700"],
    ["COMPLETED", "Livré", "Delivered", "bg-blue-700"],
    ["OUT_OF_STOCK", "Rupture", "Out of stock", "bg-red-700"],
    ["FOUND", "Trouvé", "Found", "bg-blue-700"],
    ["ALTERNATIVE_PROPOSED", "Alternative proposée", "Alternative proposed", "bg-blue-700"],
    ["ALTERNATIVE_ACCEPTED", "Alternative acceptée", "Alternative accepted", "bg-blue-700"],
    ["ALTERNATIVE_DECLINED", "Alternative refusée", "Alternative declined", "bg-blue-700"],
    ["ARCHIVED", "État inconnu", "Unknown status", "bg-blue-700"],
  ])("shows the real state when the replay returns %s", async (status, fr, en, tone) => {
    holdBackoff();
    app.createTicket.mockRejectedValueOnce(app.offline());
    app.createTicket.mockResolvedValue(app.makeTicket({ status: status as Ticket["status"] }));
    await app.renderFloor();
    await tap("8");
    await screen.findByText(WAITING);
    await goOnline();
    const text = `Demande #017 (Air Max 90, taille 8, Noir) : ${fr}`;
    expect(await screen.findByText(text)).toHaveClass(tone);

    act(() => app.saveProfile({ locale: "en" }));
    await userEvent.click(await screen.findByRole("button", { name: /Request .* size 7.5,/ }));
    expect(
      await screen.findByText(`Request #017 (Air Max 90, size 7.5, Noir): ${en}`),
    ).toHaveClass(tone);
    expect(screen.queryByText(/envoyée au runner|sent to the runner/)).not.toBeInTheDocument();
  });

  it("reloads the catalogue after delivery if the last resync had failed", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValueOnce(app.offline()).mockResolvedValue(app.makeTicket());
    const { socket } = await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    app.getProducts.mockRejectedValueOnce(app.offline());
    await act(async () => socket.onRejected?.());
    app.getProducts.mockClear();
    await goOnline();
    await screen.findByText(SENT);
    await waitFor(() => expect(app.getProducts).toHaveBeenCalledTimes(1));
  });
});

describe("server recovery", () => {
  /** Trois échecs serveur : en pause, relances automatiques hors de portée du test. */
  async function renderPaused() {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.apiError(503, "INTERNAL_ERROR"));
    const view = await app.renderFloor();
    await tap();
    await screen.findByText(SERVER_DOWN);
    for (const calls of [2, 3]) {
      await goOnline();
      await waitFor(() => expect(app.createTicket).toHaveBeenCalledTimes(calls));
      await settle();
    }
    return view;
  }
  const sentKeys = () =>
    new Set(app.createTicket.mock.calls.map(([body]) => body.clientRequestId));

  it("resends a paused request once a resync succeeds", async () => {
    const { socket } = await renderPaused();
    app.createTicket.mockResolvedValue(app.makeTicket());
    await act(async () => socket.onRejected());
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    await settle();
    expect(app.createTicket).toHaveBeenCalledTimes(4);
    expect(sentKeys().size).toBe(1);
  });

  it("does not resend when only half of the resync succeeds", async () => {
    const { socket } = await renderPaused();
    app.getProducts.mockRejectedValueOnce(app.offline());
    await act(async () => socket.onRejected());
    await settle();
    expect(app.createTicket).toHaveBeenCalledTimes(3);
  });

  it("tries once for a reconnection and its resync, even if the server still fails", async () => {
    const { socket } = await renderPaused();
    const items = await app.getProducts(1);
    // La relecture finit après l'échec de la relance.
    app.getProducts.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return items;
    });
    await act(async () => {
      socket.onStatus("connected");
      socket.onConnected();
    });
    await settle(250);
    await settle(); // `act` n'applique la fin de la relecture qu'en sortant.
    expect(app.createTicket).toHaveBeenCalledTimes(4);
    expect(screen.getByText(SERVER_DOWN)).toBeInTheDocument();
  });
});

describe("app reload", () => {
  it("shows the stored request without a catalogue, then resends it", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    const body = app.createTicket.mock.calls[0]?.[0];
    cleanup();

    app = await loadApp();
    app.createTicket.mockRejectedValueOnce(app.offline()).mockResolvedValue(app.makeTicket());
    await app.renderFloor({ empty: true });
    expect(await screen.findByText(WAITING)).toBeInTheDocument();
    expect(requests().getByText("Air Max 90")).toBeInTheDocument();
    await waitFor(() => expect(app.createTicket).toHaveBeenCalledTimes(1));
    await goOnline();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(app.createTicket).toHaveBeenLastCalledWith(body);
    await queueIsEmpty();
  });

  it("resends from the home page", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    cleanup();

    app = await loadApp();
    app.createTicket.mockResolvedValue(app.makeTicket());
    await app.renderHome();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    await queueIsEmpty();
  });
});

describe("definitive refusal", () => {
  it.each([
    [409, "VARIANT_OUT_OF_STOCK", /vient de passer en rupture/],
    [409, "IDEMPOTENCY_KEY_REUSED", /n'a pas pu être confirmée/],
    [403, "FORBIDDEN", /Votre rôle ne permet pas/],
  ] as const)("moves a %s %s to the failures until dismissed", async (status, code, reason) => {
    app.createTicket.mockRejectedValueOnce(app.apiError(status, code));
    app.createTicket.mockResolvedValue(app.makeTicket());
    await app.renderFloor();
    await tap("8");
    expect(await screen.findByText("Échec de l'envoi")).toBeInTheDocument();
    expect(await requests().findByText(reason)).toBeInTheDocument();
    expect(await screen.findAllByText(reason)).toHaveLength(2); // Avec le toast.
    expect(await rows("queue")).toEqual([]);

    // La demande suivante part ; celle-ci n'est jamais renvoyée.
    await tap("7.5");
    await screen.findByText(SENT);
    await goOnline();
    await settle();
    expect(app.createTicket.mock.calls.map(([b]) => b.requestedVariantId)).toEqual([42, 43]);
    cleanup();

    app = await loadApp();
    await app.renderFloor();
    expect(await requests().findByText(reason)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Masquer l'échec : Air Max 90/ }));
    expect(screen.queryByText("Échec de l'envoi")).not.toBeInTheDocument();
    await waitFor(async () => expect(await rows("failed")).toEqual([]));
    expect(app.createTicket).not.toHaveBeenCalled();
  });

  it("does not block the requests queued behind it", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap("8");
    await tap("7.5");
    await waitFor(() => expect(screen.getAllByText(WAITING)).toHaveLength(2));
    app.createTicket
      .mockReset()
      .mockRejectedValueOnce(app.apiError(409, "VARIANT_OUT_OF_STOCK"))
      .mockResolvedValue(app.makeTicket());
    await goOnline();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(screen.getByText("Échec de l'envoi")).toBeInTheDocument();
    await queueIsEmpty();
  });
});

describe("cancel and expiry on the floor", () => {
  const CANCEL = { name: "Annuler la demande : Air Max 90, taille 8, Noir" };
  const goOffline = () => vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

  it("cancels a request that never left the phone, in one tap and without network", async () => {
    await app.renderFloor();
    await settle(); // Le premier chargement prouverait que le réseau marche.
    goOffline();
    await tap();
    expect(await screen.findByText(WAITING)).toBeInTheDocument();
    await userEvent.click(requests().getByRole("button", CANCEL));
    expect(
      await screen.findByText("Demande annulée : Air Max 90, taille 8, Noir"),
    ).toBeInTheDocument();
    expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument();
    await queueIsEmpty();
    expect(app.createTicket).not.toHaveBeenCalled();
    expect(app.cancelTicket).not.toHaveBeenCalled();
    expect(app.cancelByKey).not.toHaveBeenCalled();
  });

  it("sends although the browser says offline, once the socket connects", async () => {
    app.createTicket.mockResolvedValue(app.makeTicket());
    const { socket } = await app.renderFloor();
    // Après le premier chargement : sa réussite prouverait déjà que le réseau marche.
    await settle();
    goOffline();
    await tap();
    await screen.findByText(WAITING);
    expect(app.createTicket).not.toHaveBeenCalled();
    await act(async () => socket.onStatus("connected"));
    expect(await screen.findByText(SENT)).toBeInTheDocument();
  });

  it("sends although the browser says offline, once a REST resync succeeds", async () => {
    app.createTicket.mockResolvedValue(app.makeTicket());
    await app.renderFloor();
    await settle();
    goOffline();
    await tap();
    await screen.findByText(WAITING);
    expect(app.createTicket).not.toHaveBeenCalled();
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(await screen.findByText(SENT)).toBeInTheDocument();
  });

  it("cancels on the server a request tapped while its send is in flight", async () => {
    const ticket = app.makeTicket();
    let answer: (ticket: Ticket) => void = () => undefined;
    let confirm: () => void = () => undefined;
    app.createTicket.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    app.cancelByKey.mockImplementation(async (clientRequestId) => {
      await new Promise<void>((resolve) => (confirm = resolve));
      return { clientRequestId, outcome: "CANCELLED", ticket: { ...ticket, status: "CANCELLED" } };
    });
    await app.renderFloor();
    await tap();
    await waitFor(() => expect(app.createTicket).toHaveBeenCalled());
    const key = app.createTicket.mock.calls[0]?.[0].clientRequestId;
    await userEvent.click(await requests().findByRole("button", CANCEL));
    expect(await requests().findByText("Annulation…")).toBeInTheDocument();
    expect(requests().queryByRole("button", CANCEL)).not.toBeInTheDocument();

    // Le POST n'a toujours pas répondu : l'annulation est déjà partie.
    await waitFor(() => expect(app.cancelByKey).toHaveBeenCalledExactlyOnceWith(key));
    await act(async () => confirm());
    expect(await screen.findByText("Demande #017 annulée")).toBeInTheDocument();
    expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument();

    // Sa réponse tardive ne fait rien réapparaître.
    await act(async () => answer({ ...ticket, clientRequestId: key ?? null }));
    await settle();
    expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument();
    expect(screen.getAllByText("Demande #017 annulée")).toHaveLength(1);
    expect(app.cancelByKey).toHaveBeenCalledTimes(1);
    expect(app.cancelTicket).not.toHaveBeenCalled();
    expect(app.createTicket).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(SENT)).not.toBeInTheDocument();
    await queueIsEmpty();
  });

  /** Demande créée sur le serveur, réponse perdue : la carte attend. */
  async function renderLost() {
    holdBackoff();
    const server = fakeServer(app);
    app.createTicket.mockImplementation(async (body) => {
      await server.reply(body);
      throw app.offline();
    });
    const view = await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    const [ticket] = server.tickets.values();
    app.createTicket.mockClear();
    return { ...view, socket: view.socket, ticket: ticket as Ticket };
  }
  const card = () => requests().getByText("Air Max 90").closest("li") as HTMLElement;
  const tapCancel = () => userEvent.click(requests().getByRole("button", CANCEL));

  it.each([
    [
      "fr",
      "Le ticket est déjà pris en charge par un runner (statut FOUND).",
      "Air Max 90, taille 8, Noir : trop tard pour annuler, un runner a déjà pris la demande (statut : Trouvé).",
    ],
    [
      "en",
      "Le ticket est déjà pris en charge par un runner (statut ALTERNATIVE_PROPOSED).",
      "Air Max 90, size 8, Noir: too late to cancel, a runner already took the request (status: Alternative proposed).",
    ],
    [
      "fr",
      "Refusé.",
      "Air Max 90, taille 8, Noir : trop tard pour annuler, un runner a déjà pris la demande.",
    ],
  ] as const)("says that the runner was faster (%s, %j)", async (locale, message, text) => {
    const { ticket } = await renderLost();
    const taken: Ticket = { ...ticket, status: "FOUND" };
    app.getTickets.mockResolvedValue({ storeId: 1, status: "ACTIVE", items: [taken] });
    app.cancelByKey.mockRejectedValue(app.apiError(409, "TICKET_ALREADY_CLAIMED", message));
    act(() => app.saveProfile({ locale }));
    await userEvent.click(
      screen.getByRole("button", { name: /^(Annuler la demande|Cancel request)/ }),
    );
    expect(await screen.findByText(text)).toBeInTheDocument();
    await queueIsEmpty();
    expect(await screen.findByText("#001")).toBeInTheDocument(); // Relu par REST.
    expect(screen.queryByText(/^(Annulation…|Cancelling…)$/)).not.toBeInTheDocument();
    expect(app.createTicket).not.toHaveBeenCalled();
  });

  it.each(["waiting", "expired"])("drops a %s card once REST lists its ticket", async (state) => {
    const { ticket, socket } = await renderLost();
    if (state === "expired") {
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
      await goOnline();
      await requests().findByText("Expirée");
    }
    app.createTicket.mockClear();
    app.getTickets.mockResolvedValue({ storeId: 1, status: "ACTIVE", items: [ticket] });
    await act(async () => socket.onRejected());
    expect(await requests().findByText("#001")).toBeInTheDocument();
    expect(requests().getAllByText("Air Max 90")).toHaveLength(1);
    expect(requests().queryByText(state === "expired" ? "Expirée" : WAITING)).toBeNull();
    await queueIsEmpty();
  });

  it.each(["waiting", "expired"])("drops a %s card once the socket sends its ticket", async (state) => {
    const { ticket, socket } = await renderLost();
    if (state === "expired") {
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
      await goOnline();
      await requests().findByText("Expirée");
    }
    app.createTicket.mockClear();
    act(() => socket.onTicket("TICKET_CREATED", ticket));
    // Dès le rendu du ticket, sans attendre l'écriture sur l'appareil.
    expect(requests().getByText("#001")).toBeInTheDocument();
    expect(requests().getAllByText("Air Max 90")).toHaveLength(1);
    expect(await screen.findAllByText("Demande #001 envoyée au runner")).toHaveLength(1);
    await queueIsEmpty();
    expect(app.createTicket).not.toHaveBeenCalled();
  });

  it("moves a pending cancellation to the ticket card, until CANCELLED arrives", async () => {
    const { ticket, socket } = await renderLost();
    app.cancelByKey.mockRejectedValue(app.apiError(503, "INTERNAL_ERROR"));
    await tapCancel();
    await waitFor(() => expect(app.cancelByKey).toHaveBeenCalledTimes(1));
    act(() => socket.onTicket("TICKET_CREATED", ticket));
    expect(requests().getAllByText("Air Max 90")).toHaveLength(1);
    expect(within(card()).getByText("#001")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: /Annuler la demande #001/ })).toBeDisabled();
    await settle();
    expect(await rows("queue")).toHaveLength(1);

    act(() => socket.onTicket("TICKET_UPDATED", { ...ticket, status: "CANCELLED" }));
    expect(await screen.findByText("Demande #001 annulée")).toBeInTheDocument();
    expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument();
    await queueIsEmpty();
    expect(app.createTicket).not.toHaveBeenCalled();
  });

  it.each(["its own card", "the ticket card"])(
    "offers exactly Retry and Remove once the cancellation gives up, on %s",
    async (where) => {
      const { ticket, socket } = await renderLost();
      app.cancelByKey.mockRejectedValue(app.apiError(503, "INTERNAL_ERROR"));
      await tapCancel();
      await waitFor(() => expect(app.cancelByKey).toHaveBeenCalledTimes(1));
      if (where === "the ticket card") {
        act(() => socket.onTicket("TICKET_CREATED", ticket));
      }
      await settle();
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
      await goOnline();
      expect(await requests().findByText("Annulation non confirmée")).toBeInTheDocument();
      expect(within(card()).getAllByRole("button").map((x) => x.textContent)).toEqual([
        "Réessayer",
        "Retirer",
      ]);
      expect(
        screen.getByText(/^Air Max 90, taille 8, Noir : Annulation non confirmée/),
      ).toBeInTheDocument(); // Aussi en toast, visible sur toutes les pages.
      vi.mocked(Date.now).mockRestore();

      app.cancelByKey.mockReset().mockImplementation(async (clientRequestId) => ({
        clientRequestId,
        outcome: "CANCELLED",
        ticket: { ...ticket, status: "CANCELLED" },
      }));
      await userEvent.click(
        within(card()).getByRole("button", {
          name: "Réessayer l'annulation : Air Max 90, taille 8, Noir",
        }),
      );
      expect(await screen.findByText("Demande #001 annulée")).toBeInTheDocument();
      expect(app.cancelByKey).toHaveBeenCalledExactlyOnceWith(ticket.clientRequestId);
      expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument();
      expect(app.createTicket).not.toHaveBeenCalled();
    },
  );

  describe.each([
    ["fr", "Le ticket peut rester actif chez le runner", /^Retirer l'annulation/],
    ["en", "The ticket may still be active for the runner", /^Remove cancellation/],
  ] as const)("warns next to Remove that the ticket may stay active (%s)", (locale, text, remove) => {
    it.each([
      ["refused", "its own card"],
      ["refused", "the ticket card"],
      ["expired", "its own card"],
      ["expired", "the ticket card"],
    ])("%s, on %s", async (end, where) => {
      const { ticket, socket } = await renderLost();
      app.cancelByKey.mockRejectedValue(
        end === "refused" ? app.apiError(403, "FORBIDDEN") : app.apiError(503, "INTERNAL_ERROR"),
      );
      await tapCancel();
      await waitFor(() => expect(app.cancelByKey).toHaveBeenCalledTimes(1));
      act(() => app.saveProfile({ locale }));
      if (where === "the ticket card") {
        // Une resynchronisation après le refus doit retrouver le même ticket.
        app.getTickets.mockImplementation(async (storeId, status) => ({
          storeId,
          status: status ?? "ACTIVE",
          items: status === "ACTIVE" ? [ticket] : [],
        }));
        act(() => socket.onTicket("TICKET_CREATED", ticket));
        await requests().findByText("#001");
      }
      await settle();
      if (end === "expired") {
        expect(screen.queryByText(text)).not.toBeInTheDocument(); // Encore en cours.
        const now = Date.now();
        vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
        await goOnline();
      }
      expect(await requests().findByText(text)).toBeVisible();
      await waitFor(() => {
        expect(within(card()).queryAllByText("#001")).toHaveLength(
          where === "the ticket card" ? 1 : 0,
        );
        expect(within(card()).getByText(text)).toBeVisible();
        expect(within(card()).getByRole("button", { name: remove })).toHaveAccessibleDescription(
          text,
        );
      });
    });
  });

  it("removes an unconfirmed cancellation, labelled in English", async () => {
    await renderLost();
    app.cancelByKey.mockRejectedValue(app.apiError(403, "FORBIDDEN"));
    await tapCancel();
    act(() => app.saveProfile({ locale: "en" }));
    expect(await requests().findByText("Cancellation not confirmed")).toBeInTheDocument();
    expect(requests().getByText("Your role doesn't allow this action.")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove cancellation: Air Max 90, size 8, Noir" }),
    );
    expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument();
    await queueIsEmpty();
  });

  it("drops the card without a toast when the replay says REQUEST_CANCELLED", async () => {
    await renderLost();
    app.createTicket.mockReset().mockRejectedValue(app.apiError(409, "REQUEST_CANCELLED"));
    await goOnline();
    await queueIsEmpty();
    await waitFor(() => expect(requests().queryByText("Air Max 90")).not.toBeInTheDocument());
    expect(screen.queryByText("Échec de l'envoi")).not.toBeInTheDocument();
    expect(screen.queryByText(/annulée|envoyée/)).not.toBeInTheDocument();
    expect(await rows("failed")).toEqual([]);
  });

  it("offers exactly Resend and Remove once expired", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    const body = app.createTicket.mock.calls[0]?.[0];
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
    app.createTicket.mockReset().mockResolvedValue(app.makeTicket());
    await goOnline();
    expect(await requests().findByText("Expirée")).toBeInTheDocument();
    const card = requests().getByText("Expirée").closest("li") as HTMLElement;
    expect(within(card).getAllByRole("button").map((x) => x.textContent)).toEqual([
      "Renvoyer",
      "Retirer",
    ]);
    expect(app.createTicket).not.toHaveBeenCalled();
    vi.mocked(Date.now).mockRestore();
    await userEvent.click(within(card).getByRole("button", { name: /^Renvoyer la demande/ }));
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(app.createTicket).toHaveBeenCalledExactlyOnceWith(body);
  });

  it("names the item in the failure toast", async () => {
    app.createTicket.mockRejectedValue(app.apiError(409, "VARIANT_OUT_OF_STOCK"));
    await app.renderFloor();
    await tap();
    expect(
      await screen.findByText(/^Air Max 90, taille 8, Noir : .*vient de passer en rupture/),
    ).toBeInTheDocument();
  });

  it("labels a server failure in English", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.apiError(503, "INTERNAL_ERROR"));
    await app.renderFloor();
    act(() => app.saveProfile({ locale: "en" }));
    await userEvent.click(await screen.findByRole("button", { name: /Request .* size 8,/ }));
    expect(await screen.findByText("Server unavailable, retrying…")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cancel request: Air Max 90, size 8, Noir" }),
    ).toHaveTextContent("Cancel");
  });
});

describe("session", () => {
  const signIn = (target: App, staff: StaffProfile, token: string) =>
    act(async () =>
      target.saveSession({ token, expiresAt: "2026-12-27T00:00:00.000Z", staff }),
    );

  it("keeps the request on a 401 and sends it only for its author, in their store", async () => {
    app.createTicket.mockImplementation(async () => {
      app.expireSession(app.TOKEN);
      throw app.apiError(401, "UNAUTHORIZED");
    });
    await app.renderFloor();
    await tap();
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith("/login"));
    expect(await rows("queue")).toHaveLength(1);
    app.createTicket.mockReset().mockResolvedValue(app.makeTicket());

    await signIn(app, app.makeStaff({ id: 2, name: "Lina" }), "jwt-lina");
    await settle();
    expect(screen.queryByText(WAITING)).not.toBeInTheDocument();
    await signIn(app, app.makeStaff({ storeId: 2, storeCode: "LAV-01" }), "jwt-laval");
    await goOnline();
    await settle();
    expect(app.createTicket).not.toHaveBeenCalled();
    expect(await rows("queue")).toHaveLength(1);

    await signIn(app, app.makeStaff(), "jwt-camille-2");
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(app.createTicket).toHaveBeenCalledTimes(1);
    await queueIsEmpty();
  });

  it("does not send when another tab has just switched staff", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    app.createTicket.mockClear();
    // Écriture directe : l'événement `storage` n'est pas encore arrivé.
    window.localStorage.setItem(
      app.SESSION_KEY,
      JSON.stringify({ token: "jwt-lina", expiresAt: "", staff: app.makeStaff({ id: 2 }) }),
    );
    await goOnline();
    await settle();
    expect(app.createTicket).not.toHaveBeenCalled();
    expect(await rows("queue")).toHaveLength(1);
  });

  it("tells /login that requests are kept, without details", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    act(() => app.clearSession());
    expect(await rows("queue")).toHaveLength(1);
    cleanup();

    await app.renderLogin();
    expect(await screen.findByText(UNSENT_NOTICE)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Air Max|Camille/);
  });

  it("shows no notice on /login when nothing is waiting", async () => {
    await app.renderLogin();
    await settle();
    expect(screen.queryByText(UNSENT_NOTICE)).not.toBeInTheDocument();
  });
});

describe("storage and locks", () => {
  it("falls back to localStorage, and finds the request after a reload", async () => {
    holdBackoff();
    vi.stubGlobal("indexedDB", undefined);
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    await tap();
    await screen.findByText(WAITING);
    const body = app.createTicket.mock.calls[0]?.[0];
    cleanup();

    app = await loadApp();
    app.createTicket.mockResolvedValue(app.makeTicket());
    await app.renderFloor();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(app.createTicket).toHaveBeenCalledExactlyOnceWith(body);
    await waitFor(() =>
      expect(Object.keys(window.localStorage).filter((k) => k.includes("outbox"))).toEqual([]),
    );
  });

  it("warns when the request is only in memory, and still sends it", async () => {
    holdBackoff();
    app.createTicket.mockRejectedValue(app.offline());
    await app.renderFloor();
    vi.stubGlobal("indexedDB", undefined);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await tap();
    expect(await screen.findByText(/Demande en attente. Gardez/)).toBeInTheDocument();
    expect(screen.getByText("Gardez l'application ouverte")).toBeInTheDocument();
    app.createTicket.mockResolvedValue(app.makeTicket());
    await goOnline();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(screen.queryByText(WAITING)).not.toBeInTheDocument();
  });

  it("reopens a connection closed by the browser", async () => {
    app.createTicket.mockResolvedValue(app.makeTicket());
    const opened: IDBDatabase[] = [];
    const open = indexedDB.open.bind(indexedDB);
    vi.spyOn(indexedDB, "open").mockImplementation((...args) => {
      const request = open(...args);
      request.addEventListener("success", () => opened.push(request.result));
      return request;
    });
    await app.renderFloor();
    await waitFor(() => expect(opened).toHaveLength(1));
    await settle();
    opened[0]?.close();
    await tap();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(opened).toHaveLength(2);
    expect(Object.keys(window.localStorage).some((k) => k.includes("outbox"))).toBe(false);
  });

  it("sends under a Web Lock shared by the tabs", async () => {
    let held = 0;
    const request = vi.fn(
      async (_name: string, _options: LockOptions, task: () => Promise<unknown>) => {
        held += 1;
        try {
          return await task();
        } finally {
          held -= 1;
        }
      },
    );
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    const heldAtSend: number[] = [];
    app.createTicket.mockImplementation(async () => {
      heldAtSend.push(held);
      return app.makeTicket();
    });
    await app.renderFloor();
    await tap();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(heldAtSend).toEqual([1]);
    expect(request.mock.calls[0]?.[0]).toBe("store-runner:outbox:1:1");
  });

  it("still sends when the lock is refused", async () => {
    const request = vi.fn().mockRejectedValue(new DOMException("held", "TimeoutError"));
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    app.createTicket.mockResolvedValue(app.makeTicket());
    await app.renderFloor();
    await tap();
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(app.createTicket).toHaveBeenCalledTimes(1);
  });
});
