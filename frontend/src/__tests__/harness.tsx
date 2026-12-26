import { act, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { AppProviders } from "@/components/AppProviders";
import * as api from "@/lib/api";
import { clearSession, saveSession } from "@/lib/session";
import { saveProfile } from "@/lib/storage";
import { connectRealtime, type RealtimeOptions } from "@/lib/ws";
import type { Product, StaffProfile, Ticket } from "@/types/api";
import { makeStaff, TOKEN } from "./fixtures";

interface RenderOptions {
  products?: Product[];
  tickets?: Ticket[];
  /** Employé connecté ; `null` pour une visite sans session. Manager par défaut. */
  staff?: StaffProfile | null;
  /** Réponse de `GET /auth/me` ; par défaut, le profil de `staff`. */
  me?: Promise<StaffProfile>;
}

/**
 * Rend une vue avec les vrais providers, session revalidée ; seuls le REST, le socket et le
 * routeur sont simulés. Le fichier de test doit appeler `vi.mock("@/lib/api")` (dont `getMe`)
 * et `vi.mock("@/lib/ws")`.
 */
export async function renderApp(
  ui: ReactElement,
  { products = [], tickets = [], staff = makeStaff(), me }: RenderOptions = {},
) {
  saveProfile({ zone: "Femme", locale: "fr", soundEnabled: true });
  if (staff) {
    saveSession({ token: TOKEN, expiresAt: "2026-12-27T00:00:00.000Z", staff });
    vi.mocked(api.getMe).mockReturnValue(me ?? Promise.resolve(staff));
  } else {
    clearSession();
  }
  const storeId = staff?.storeId ?? 1;
  vi.mocked(api.getProducts).mockResolvedValue({ storeId, items: products });
  vi.mocked(api.getTickets).mockResolvedValue({ storeId, status: "ACTIVE", items: tickets });

  const sockets: (RealtimeOptions & { closed: boolean })[] = [];
  vi.mocked(connectRealtime).mockImplementation((options) => {
    const socket = { ...options, closed: false };
    sockets.push(socket);
    return {
      close: () => {
        socket.closed = true;
      },
    };
  });

  const view = render(<AppProviders>{ui}</AppProviders>);
  await act(async () => undefined);
  return {
    ...view,
    sockets,
    /** Dernier socket ouvert. */
    get socket(): RealtimeOptions {
      const last = sockets.at(-1);
      if (!last) throw new Error("connectRealtime was not called");
      return last;
    },
  };
}
