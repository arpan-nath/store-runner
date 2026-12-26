import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloorView } from "@/components/FloorView";
import { RunnerView } from "@/components/RunnerView";
import { getVapidPublicKey, subscribePush, unsubscribePush } from "@/lib/api";
import { urlBase64ToUint8Array } from "@/lib/push";
import { renderApp } from "./harness";

vi.mock("@/lib/ws");
vi.mock("@/lib/sound", () => ({
  isAudioUnlocked: () => true,
  unlockAudio: () => Promise.resolve(true),
  playChime: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ApiClientError: actual.ApiClientError,
    isUnauthorized: actual.isUnauthorized,
    getMe: vi.fn(),
    getProducts: vi.fn(),
    getTickets: vi.fn(),
    getVapidPublicKey: vi.fn(),
    subscribePush: vi.fn(),
    unsubscribePush: vi.fn(),
  };
});

const ENDPOINT = "https://push.example.com/abc";
const PAYLOAD = {
  storeId: 1,
  subscriberName: "Camille",
  endpoint: ENDPOINT,
  keys: { p256dh: "p-key", auth: "a-key" },
};

const subscription = {
  endpoint: ENDPOINT,
  toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "p-key", auth: "a-key" } }),
  unsubscribe: vi.fn(),
};
let current: typeof subscription | null;
const subscribe = vi.fn();
const register = vi.fn();
const requestPermission = vi.fn<() => Promise<NotificationPermission>>();

beforeEach(() => {
  vi.clearAllMocks();
  current = null;
  subscription.unsubscribe.mockImplementation(() => {
    current = null;
    return Promise.resolve(true);
  });
  subscribe.mockImplementation(() => {
    current = subscription;
    return Promise.resolve(subscription);
  });
  requestPermission.mockResolvedValue("granted");
  const registration = {
    pushManager: { getSubscription: () => Promise.resolve(current), subscribe },
  };
  register.mockResolvedValue(registration);
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register,
      ready: Promise.resolve(registration),
      getRegistration: () => Promise.resolve(registration),
    },
  });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { requestPermission });
  vi.mocked(getVapidPublicKey).mockResolvedValue({ enabled: true, publicKey: "AQID-_8" });
  vi.mocked(subscribePush).mockResolvedValue(undefined);
  vi.mocked(unsubscribePush).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

async function tapToggle(name: string) {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
}

describe("push notifications", () => {
  it("subscribes the runner, then unsubscribes", async () => {
    await renderApp(<RunnerView />);
    await tapToggle("Push coupé");

    const on = await screen.findByRole("button", { name: "Push activé" });
    expect(on).toHaveAttribute("aria-pressed", "true");
    expect(register).toHaveBeenCalledExactlyOnceWith("/sw.js");
    expect(subscribe).toHaveBeenCalledExactlyOnceWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3, 251, 255]),
    });
    expect(subscribePush).toHaveBeenCalledExactlyOnceWith({ ...PAYLOAD, role: "RUNNER" });

    await tapToggle("Push activé");
    expect(await screen.findByRole("button", { name: "Push coupé" })).toBeEnabled();
    expect(unsubscribePush).toHaveBeenCalledExactlyOnceWith({ endpoint: ENDPOINT });
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("reflects an existing subscription and attaches it to the current station", async () => {
    current = subscription;
    await renderApp(<FloorView />);
    expect(await screen.findByRole("button", { name: "Push activé" })).toBeEnabled();
    expect(subscribePush).toHaveBeenCalledExactlyOnceWith({ ...PAYLOAD, role: "ASSOCIATE" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("explains a denied permission", async () => {
    requestPermission.mockResolvedValue("denied");
    await renderApp(<RunnerView />);
    await tapToggle("Push coupé");
    expect(await screen.findByText(/Notifications bloquées/)).toBeInTheDocument();
    expect(subscribe).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Push coupé" })).toBeEnabled();
  });

  it("rolls the subscription back when the server rejects it", async () => {
    vi.mocked(subscribePush).mockRejectedValue(new Error("offline"));
    await renderApp(<RunnerView />);
    await tapToggle("Push coupé");
    expect(await screen.findByText(/Impossible de modifier les notifications/)).toBeInTheDocument();
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Push coupé" })).toBeInTheDocument();
  });

  it("degrades when the server has no VAPID key", async () => {
    vi.mocked(getVapidPublicKey).mockResolvedValue({ enabled: false, publicKey: null });
    await renderApp(<RunnerView />);
    expect(await screen.findByText("Push non configuré")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Push/ })).not.toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });

  it("degrades when the browser has no push support", async () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    await renderApp(<FloorView />);
    expect(await screen.findByText("Push non supporté")).toBeInTheDocument();
    expect(getVapidPublicKey).not.toHaveBeenCalled();
  });
});

describe("urlBase64ToUint8Array", () => {
  it("decodes a real, unpadded VAPID key length", () => {
    expect(urlBase64ToUint8Array("A".repeat(87))).toHaveLength(65);
  });
});
