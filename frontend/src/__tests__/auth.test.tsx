import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminView } from "@/components/admin/AdminView";
import { AppHeader } from "@/components/AppHeader";
import { FloorView } from "@/components/FloorView";
import { HomeView } from "@/components/HomeView";
import { LoginView } from "@/components/LoginView";
import { RunnerView } from "@/components/RunnerView";
import { StatsView } from "@/components/StatsView";
import { StockView } from "@/components/StockView";
import {
  createTicket,
  getDailyStats,
  getProducts,
  getStaff,
  getStores,
  getTickets,
  lookupProductByCode,
} from "@/lib/api";
import { expireSession, loadSession, saveSession } from "@/lib/session";
import { connectRealtime } from "@/lib/ws";
import type { StaffProfile, StaffRole } from "@/types/api";
import { apiError, makeProduct, makeStaff, makeTicket, TOKEN } from "./fixtures";
import { renderApp } from "./harness";
import { navigation } from "./navigation";

vi.mock("@/lib/ws");
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ApiClientError: actual.ApiClientError,
    isUnauthorized: actual.isUnauthorized,
    getMe: vi.fn(),
    getProducts: vi.fn(),
    getTickets: vi.fn(),
    getStores: vi.fn(),
    getStaff: vi.fn(),
    getDailyStats: vi.fn(),
    createTicket: vi.fn(),
    lookupProductByCode: vi.fn(),
  };
});

const LAVAL = { storeId: 2, storeCode: "LAV-01", storeName: "Laval" };
const { replace } = navigation.router;

const VIEWS: [string, ReactElement, string, StaffRole[]][] = [
  ["/", <HomeView key="home" />, "Bonjour Camille", ["ASSOCIATE", "RUNNER", "MANAGER"]],
  ["/floor", <FloorView key="floor" />, "Demandes en cours", ["ASSOCIATE", "MANAGER"]],
  ["/runner", <RunnerView key="runner" />, "File des demandes", ["RUNNER", "MANAGER"]],
  ["/stock", <StockView key="stock" />, "Stock rapide", ["RUNNER", "MANAGER"]],
  ["/stats", <StatsView key="stats" />, "Stats du jour", ["ASSOCIATE", "RUNNER", "MANAGER"]],
  ["/admin", <AdminView key="admin" />, "Administration", ["MANAGER"]],
];
const content = (name: string) =>
  screen.queryByRole("heading", { name }) ?? screen.queryByRole("region", { name });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getStores).mockResolvedValue({ items: [] });
  vi.mocked(getStaff).mockResolvedValue({ storeId: 1, items: [] });
  vi.mocked(getDailyStats).mockRejectedValue(new Error("unused"));
});

describe("route guards", () => {
  it.each(VIEWS)("sends an anonymous visitor of %s to /login", async (_path, view, marker) => {
    await renderApp(view, { staff: null });
    expect(replace).toHaveBeenCalledExactlyOnceWith("/login");
    expect(content(marker)).toBeNull();
    expect(connectRealtime).not.toHaveBeenCalled();
    expect(getProducts).not.toHaveBeenCalled();
  });

  const cases = VIEWS.flatMap(([path, view, marker, roles]) =>
    (["ASSOCIATE", "RUNNER", "MANAGER"] as const).map(
      (role) => [role, roles.includes(role) ? "opens" : "is kept out of", path, view, marker] as const,
    ),
  );
  it.each(cases)("%s %s %s", async (role, outcome, _path, view, marker) => {
    await renderApp(view, { staff: makeStaff({ role }) });
    if (outcome === "opens") {
      expect(content(marker)).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
    } else {
      expect(content(marker)).toBeNull();
      expect(replace).toHaveBeenCalledExactlyOnceWith("/");
      expect(getStaff).not.toHaveBeenCalled();
    }
  });
});

describe("startup revalidation", () => {
  it("waits for /auth/me, then shows the updated profile", async () => {
    let answer: (staff: StaffProfile) => void = () => undefined;
    const me = new Promise<StaffProfile>((resolve) => (answer = resolve));
    await renderApp(<HomeView />, { me });
    expect(screen.getByText("Chargement…")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(connectRealtime).not.toHaveBeenCalled();
    await act(async () => answer(makeStaff({ name: "Lina", role: "RUNNER" })));
    expect(screen.getByRole("heading", { name: "Bonjour Lina" })).toBeInTheDocument();
    expect(loadSession()?.staff).toMatchObject({ name: "Lina", role: "RUNNER" });
  });

  it("closes a session refused with 401", async () => {
    await renderApp(<HomeView />, { me: Promise.reject(apiError(401, "UNAUTHORIZED")) });
    expect(loadSession()).toBeNull();
    expect(replace).toHaveBeenCalledWith("/login");
  });

  it("keeps the stored session when offline", async () => {
    await renderApp(<HomeView />, { me: Promise.reject(apiError(0, "NETWORK_ERROR")) });
    expect(screen.getByRole("heading", { name: "Bonjour Camille" })).toBeInTheDocument();
    expect(loadSession()?.token).toBe(TOKEN);
  });
});

describe("session end", () => {
  it("leaves a protected view on a 401, and /login explains why without looping", async () => {
    const { sockets, unmount } = await renderApp(<FloorView />);
    act(() => expireSession(TOKEN));
    expect(replace).toHaveBeenCalledExactlyOnceWith("/login");
    expect(sockets.map((s) => s.closed)).toEqual([true]);
    unmount();

    await renderApp(<LoginView />);
    replace.mockClear();
    act(() => expireSession(TOKEN));
    await screen.findByLabelText("Magasin");
    expect(screen.getByText("Session expirée. Reconnectez-vous.")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("signs out in one tap", async () => {
    const { sockets } = await renderApp(
      <>
        <AppHeader />
        <HomeView />
      </>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Changer d'employé / Déconnexion" }),
    );
    expect(loadSession()).toBeNull();
    expect(window.localStorage.getItem("store-runner:session")).toBeNull();
    expect(sockets.map((s) => s.closed)).toEqual([true]);
    expect(replace).toHaveBeenCalledWith("/login");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("header and home", () => {
  it.each([
    ["ASSOCIATE", "Associé", ["/", "/floor", "/stats"]],
    ["RUNNER", "Runner", ["/", "/runner", "/stock", "/stats"]],
    ["MANAGER", "Manager", ["/", "/floor", "/runner", "/stock", "/stats", "/admin"]],
  ] as const)("shows %s only their own links", async (role, label, paths) => {
    navigation.pathname = "/";
    await renderApp(
      <>
        <AppHeader />
        <HomeView />
      </>,
      { staff: makeStaff({ ...LAVAL, role }) },
    );
    const hrefs = (root: HTMLElement) =>
      within(root)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"));
    expect(hrefs(screen.getByRole("navigation"))).toEqual(paths);
    expect(hrefs(screen.getByRole("main"))).toEqual(paths.slice(1));
    const banner = within(screen.getByRole("banner"));
    expect(banner.getByText("LAV-01")).toBeInTheDocument();
    expect(banner.getByText("Camille")).toBeInTheDocument();
    expect(banner.getAllByText(label).length).toBeGreaterThan(0);
  });

  it("is available in English", async () => {
    await renderApp(
      <>
        <AppHeader />
        <HomeView />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch to English" }));
    expect(screen.getByRole("button", { name: "Switch staff / Sign out" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Hello Camille" })).toBeInTheDocument();
  });
});

describe("store and identity propagation", () => {
  it("uses staff.storeId and staff.name on the floor", async () => {
    const ticket = makeTicket({ storeId: 2, associateName: "Lina", zoneLabel: "Homme" });
    vi.mocked(createTicket).mockResolvedValue(ticket);
    vi.mocked(lookupProductByCode).mockRejectedValue(apiError(404, "PRODUCT_NOT_FOUND"));
    const { socket } = await renderApp(<FloorView />, {
      products: [makeProduct({ storeId: 2 })],
      staff: makeStaff({ ...LAVAL, name: "Lina", role: "ASSOCIATE" }),
    });
    expect(socket).toMatchObject({ storeId: 2, token: TOKEN });
    expect(getProducts).toHaveBeenCalledWith(2);
    expect(getTickets).toHaveBeenCalledWith(2, "ACTIVE");

    await userEvent.selectOptions(screen.getByLabelText("Zone"), "Homme");
    await userEvent.click(await screen.findByRole("button", { name: /Demander .* taille 8,/ }));
    expect(await screen.findByText("#017")).toBeInTheDocument();
    expect(createTicket).toHaveBeenCalledExactlyOnceWith({
      storeId: 2,
      requestedVariantId: 42,
      associateName: "Lina",
      zoneLabel: "Homme",
      clientRequestId: expect.any(String),
    });

    await userEvent.click(screen.getByRole("button", { name: "Scanner" }));
    await userEvent.type(screen.getByLabelText("Code-barres ou SKU"), "123{Enter}");
    expect(lookupProductByCode).toHaveBeenCalledExactlyOnceWith(2, "123");
  });

  it("reads the stats of the employee's store", async () => {
    await renderApp(<StatsView />, { staff: makeStaff(LAVAL) });
    expect(getDailyStats).toHaveBeenCalledWith(2);
  });

  it("starts from a clean state when the token and store change", async () => {
    const { sockets } = await renderApp(<FloorView />, { tickets: [makeTicket()] });
    expect(await screen.findByText("#017")).toBeInTheDocument();
    vi.mocked(getTickets).mockResolvedValue({ storeId: 2, status: "ACTIVE", items: [] });
    act(() => saveSession({ token: "jwt-2", expiresAt: "", staff: makeStaff({ id: 2, ...LAVAL }) }));
    await waitFor(() => expect(sockets).toHaveLength(2));
    expect(sockets.map(({ storeId, token, closed }) => [storeId, token, closed])).toEqual([
      [1, TOKEN, true],
      [2, "jwt-2", false],
    ]);
    expect(getTickets).toHaveBeenLastCalledWith(2, "ACTIVE");
    expect(screen.queryByText("#017")).not.toBeInTheDocument();
  });
});
