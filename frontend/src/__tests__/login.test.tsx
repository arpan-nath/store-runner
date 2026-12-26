import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppHeader } from "@/components/AppHeader";
import { LoginView } from "@/components/LoginView";
import { getStores, pinLogin } from "@/lib/api";
import { loadSession } from "@/lib/session";
import { loadProfile, saveProfile } from "@/lib/storage";
import { connectRealtime } from "@/lib/ws";
import { apiError, makeStaff } from "./fixtures";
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
    pinLogin: vi.fn(),
  };
});

const STORES = [
  { id: 1, code: "MTL-01", name: "Montréal Centre" },
  { id: 2, code: "LAV-01", name: "Laval" },
];
const RESPONSE = {
  token: "jwt-lina",
  expiresAt: "2026-12-27T00:00:00.000Z",
  staff: makeStaff({ id: 9, storeId: 2, storeCode: "LAV-01", name: "Lina", role: "RUNNER" }),
};

const storeSelect = () => screen.findByLabelText("Magasin");
const submitButton = () => screen.getByRole("button", { name: "Valider" });
const pinLength = () => screen.getByTestId("pin-display").dataset.length;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getStores).mockReset().mockResolvedValue({ items: STORES });
  vi.mocked(pinLogin).mockReset().mockResolvedValue(RESPONSE);
});

async function openLogin(storeCode?: string) {
  await renderApp(<LoginView />, { staff: null });
  await screen.findByRole("option", { name: /MTL-01/ });
  if (storeCode) await userEvent.selectOptions(await storeSelect(), storeCode);
}

async function tap(...names: string[]) {
  for (const name of names) await userEvent.click(screen.getByRole("button", { name }));
}

describe("store selection", () => {
  it("lists the stores and remembers the last choice", async () => {
    await openLogin("LAV-01");
    expect(screen.getAllByRole("option").slice(1)).toHaveLength(2);
    expect(loadProfile().storeCode).toBe("LAV-01");
    expect(window.localStorage.getItem("store-runner:profile")).toContain("LAV-01");
  });

  it("restores the remembered store", async () => {
    saveProfile({ storeCode: "LAV-01" });
    await openLogin();
    expect(await storeSelect()).toHaveValue("LAV-01");
  });

  it("offers a retry when the stores cannot be loaded", async () => {
    vi.mocked(getStores).mockRejectedValueOnce(apiError(0, "NETWORK_ERROR"));
    await renderApp(<LoginView />, { staff: null });
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger");
    await tap("Réessayer");
    expect(await screen.findByRole("option", { name: /LAV-01/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("PIN pad", () => {
  it("signs in by touch, stores the session and goes home", async () => {
    await openLogin("LAV-01");
    await tap("2", "2", "3", "Retour arrière", "2");
    expect(submitButton()).toBeDisabled();
    await tap("0");
    expect(pinLength()).toBe("4");
    expect(screen.getByTestId("pin-display")).not.toHaveTextContent("2220");
    await userEvent.click(submitButton());

    expect(pinLogin).toHaveBeenCalledExactlyOnceWith({ storeCode: "LAV-01", pin: "2220" });
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith("/"));
    expect(loadSession()).toEqual(RESPONSE);
    expect(connectRealtime).toHaveBeenLastCalledWith(
      expect.objectContaining({ storeId: 2, token: "jwt-lina" }),
    );
  });

  it("signs in from the keyboard, even after a tap on the pad", async () => {
    await openLogin("MTL-01");
    await tap("1");
    await userEvent.keyboard("119{Backspace}1{Enter}");
    expect(pinLogin).toHaveBeenCalledExactlyOnceWith({ storeCode: "MTL-01", pin: "1111" });
  });

  it("submits with Enter after a click on another button", async () => {
    await renderApp(
      <>
        <AppHeader />
        <LoginView />
      </>,
      { staff: null },
    );
    await screen.findByRole("option", { name: /MTL-01/ });
    await userEvent.selectOptions(await storeSelect(), "MTL-01");
    await tap("Switch to English");
    await userEvent.keyboard("1111{Enter}");
    expect(pinLogin).toHaveBeenCalledExactlyOnceWith({ storeCode: "MTL-01", pin: "1111" });
    expect(loadProfile().locale).toBe("en");
  });

  it("caps the PIN at 6 digits and clears it", async () => {
    await openLogin("MTL-01");
    await userEvent.keyboard("12345678");
    expect(pinLength()).toBe("6");
    await tap("Effacer");
    expect(pinLength()).toBe("0");
  });

  it("needs a store and at least 4 digits", async () => {
    await openLogin();
    await userEvent.keyboard("1111{Enter}");
    expect(submitButton()).toBeDisabled();
    await userEvent.selectOptions(await storeSelect(), "MTL-01");
    expect(submitButton()).toBeEnabled();
    await userEvent.keyboard("{Backspace}{Enter}");
    expect(submitButton()).toBeDisabled();
    expect(pinLogin).not.toHaveBeenCalled();
  });
});

describe("failures", () => {
  it.each([
    [401, "INVALID_CREDENTIALS", "Code PIN incorrect", "Incorrect PIN", "0"],
    [401, "UNAUTHORIZED", "Code PIN incorrect", "Incorrect PIN", "0"],
    [
      429,
      "RATE_LIMITED",
      "Trop de tentatives, réessayez plus tard",
      "Too many attempts, try again later",
      "0",
    ],
    [0, "NETWORK_ERROR", /Pas de réponse du serveur/, /No response from the server/, "4"],
  ] as const)("explains %i %s in both languages", async (status, code, fr, en, length) => {
    vi.mocked(pinLogin).mockRejectedValue(apiError(status, code));
    await renderApp(
      <>
        <AppHeader />
        <LoginView />
      </>,
      { staff: null },
    );
    await screen.findByRole("option", { name: /MTL-01/ });
    await userEvent.selectOptions(await storeSelect(), "MTL-01");
    await userEvent.keyboard("1234{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(fr);
    expect(pinLength()).toBe(length);
    expect(loadSession()).toBeNull();
    expect(navigation.router.replace).not.toHaveBeenCalled();
    await tap("Switch to English");
    expect(screen.getByRole("alert")).toHaveTextContent(en);
    await userEvent.keyboard("1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("page", () => {
  it("unfolds the demo codes and fills the PIN in one tap", async () => {
    await openLogin("MTL-01");
    expect(screen.queryByRole("button", { name: "Manager 9999" })).not.toBeInTheDocument();
    await tap("Codes démo");
    expect(screen.getByText("MTL-01 / LAV-01")).toBeVisible();
    expect(screen.getByRole("button", { name: "Associé 1111" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Runner 2222" })).toBeVisible();
    await tap("Manager 9999");
    await userEvent.keyboard("{Enter}");
    expect(pinLogin).toHaveBeenCalledExactlyOnceWith({ storeCode: "MTL-01", pin: "9999" });
  });

  it("goes home when already signed in", async () => {
    await renderApp(<LoginView />);
    expect(navigation.router.replace).toHaveBeenCalledWith("/");
    expect(screen.queryByRole("button", { name: "Valider" })).not.toBeInTheDocument();
  });

  it("opens no socket and shows no protected link", async () => {
    await renderApp(
      <>
        <AppHeader />
        <LoginView />
      </>,
      { staff: null },
    );
    await storeSelect();
    expect(connectRealtime).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByTestId("connection-status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Déconnexion/ })).not.toBeInTheDocument();
  });
});
