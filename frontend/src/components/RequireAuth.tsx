"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, type ReactNode } from "react";
import { useAuth } from "@/components/AuthProvider";
import { Loading } from "@/components/ui";
import { canAccess, type ProtectedPath } from "@/lib/access";

/**
 * Garde de route : sans session, redirige vers `/login` ; sans le rôle requis, vers `/`.
 * Le contenu protégé n'est jamais monté dans l'intervalle.
 */
export function RequireAuth({ path, children }: { path: ProtectedPath; children: ReactNode }) {
  const { status, staff } = useAuth();
  const router = useRouter();
  const allowed = staff !== null && canAccess(staff.role, path);
  const redirectTo = status === "anonymous" ? "/login" : staff && !allowed ? "/" : null;

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  if (!allowed) return <Loading />;
  // Un changement d'employé depuis un autre onglet repart d'un écran neuf.
  return <Fragment key={`${staff.storeId}-${staff.id}`}>{children}</Fragment>;
}
