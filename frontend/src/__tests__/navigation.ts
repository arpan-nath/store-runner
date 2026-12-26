import { vi } from "vitest";

/** Routeur Next simulé (voir `vitest.setup.ts`). Référence stable, comme le vrai. */
export const navigation = {
  pathname: "/",
  router: { push: vi.fn<(href: string) => void>(), replace: vi.fn<(href: string) => void>() },
};

export function resetNavigation(): void {
  navigation.pathname = "/";
  navigation.router.push.mockReset();
  navigation.router.replace.mockReset();
}
