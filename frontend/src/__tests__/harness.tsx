import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { AppProviders } from "@/components/AppProviders";
import * as api from "@/lib/api";
import { saveProfile } from "@/lib/storage";
import { connectRealtime, type RealtimeOptions } from "@/lib/ws";
import type { Product, Ticket } from "@/types/api";

/**
 * Rend une vue avec les vrais providers ; seuls le REST et le socket sont simulés.
 * Le fichier de test doit appeler `vi.mock("@/lib/api")` et `vi.mock("@/lib/ws")`.
 */
export function renderApp(
  ui: ReactElement,
  { products = [], tickets = [] }: { products?: Product[]; tickets?: Ticket[] } = {},
) {
  saveProfile({ name: "Camille", zone: "Femme", locale: "fr", soundEnabled: true });
  vi.mocked(api.getProducts).mockResolvedValue({ storeId: 1, items: products });
  vi.mocked(api.getTickets).mockResolvedValue({ storeId: 1, status: "ACTIVE", items: tickets });

  let socket: RealtimeOptions | undefined;
  vi.mocked(connectRealtime).mockImplementation((options) => {
    socket = options;
    return { close: () => undefined };
  });

  const view = render(<AppProviders>{ui}</AppProviders>);
  if (!socket) throw new Error("connectRealtime was not called");
  return { ...view, socket };
}
