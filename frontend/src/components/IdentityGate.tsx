"use client";

import type { ReactNode } from "react";
import { useApp } from "@/components/AppProviders";
import { ProfilePicker } from "@/components/ProfilePicker";
import { Loading } from "@/components/ui";

/** L'API refuse un nom ou une zone vides : on les demande avant d'afficher la vue. */
export function IdentityGate({
  needsZone = false,
  children,
}: {
  needsZone?: boolean;
  children: ReactNode;
}) {
  const { profile, ready, t } = useApp();
  if (!ready) return <Loading />;
  if (!profile.name || (needsZone && !profile.zone)) {
    return (
      <main className="mx-auto w-full max-w-2xl px-3 py-6 sm:px-4">
        <h1 className="mb-6 text-2xl font-extrabold">{t("identityNeeded")}</h1>
        <ProfilePicker withZone={needsZone} />
      </main>
    );
  }
  return children;
}
