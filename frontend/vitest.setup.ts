import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { navigation, resetNavigation } from "./src/__tests__/navigation";

vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
  usePathname: () => navigation.pathname,
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetNavigation();
});
