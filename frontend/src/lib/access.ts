import type { MessageKey } from "@/lib/i18n";
import type { StaffRole } from "@/types/api";

export type ProtectedPath = "/" | "/floor" | "/runner" | "/stock" | "/stats" | "/admin";

interface ProtectedRoute {
  href: ProtectedPath;
  label: MessageKey;
  roles: readonly StaffRole[];
}

const EVERYONE: readonly StaffRole[] = ["ASSOCIATE", "RUNNER", "MANAGER"];

/** Source unique des droits : gardes de route, en-tête et accueil s'y réfèrent. */
const ROUTES: readonly ProtectedRoute[] = [
  { href: "/", label: "navHome", roles: EVERYONE },
  { href: "/floor", label: "navFloor", roles: ["ASSOCIATE", "MANAGER"] },
  { href: "/runner", label: "navRunner", roles: ["RUNNER", "MANAGER"] },
  { href: "/stock", label: "navStock", roles: ["RUNNER", "MANAGER"] },
  { href: "/stats", label: "navStats", roles: EVERYONE },
  { href: "/admin", label: "navAdmin", roles: ["MANAGER"] },
];

export function routesFor(role: StaffRole): ProtectedRoute[] {
  return ROUTES.filter((route) => route.roles.includes(role));
}

export function canAccess(role: StaffRole, path: ProtectedPath): boolean {
  return routesFor(role).some((route) => route.href === path);
}
