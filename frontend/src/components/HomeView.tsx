"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useApp } from "@/components/AppProviders";
import { ProfilePicker } from "@/components/ProfilePicker";
import type { Role } from "@/lib/storage";

export function HomeView() {
  const { profile, updateProfile, t, toast } = useApp();
  const router = useRouter();

  const enter = (role: Role) => {
    if (role === "associate" && !(profile.name && profile.zone)) {
      toast("error", t("nameZoneRequired"));
      return;
    }
    if (!profile.name) {
      toast("error", t("nameRequired"));
      return;
    }
    updateProfile({ role });
    router.push(role === "associate" ? "/floor" : "/runner");
  };

  const roles: { role: Role; title: string; hint: string }[] = [
    { role: "associate", title: t("roleAssociate"), hint: t("roleAssociateHint") },
    { role: "runner", title: t("roleRunner"), hint: t("roleRunnerHint") },
  ];

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-3 py-6 pb-28 sm:px-4">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{t("homeTitle")}</h1>
        <p className="mt-1 text-neutral-600">{t("homeIntro")}</p>
      </div>

      <ProfilePicker />

      <section aria-labelledby="role-title">
        <h2 id="role-title" className="mb-2 font-bold">
          {t("chooseRole")}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {roles.map(({ role, title, hint }) => (
            <button
              key={role}
              type="button"
              onClick={() => enter(role)}
              className={`min-h-32 rounded-2xl p-5 text-left text-white ${
                role === "associate"
                  ? "bg-blue-700 hover:bg-blue-800"
                  : "bg-neutral-950 hover:bg-neutral-800"
              } ${profile.role === role ? "ring-4 ring-blue-300" : ""}`}
            >
              <span className="block text-xl font-extrabold">{title}</span>
              <span className="mt-1 block text-white/85">{hint}</span>
            </button>
          ))}
        </div>
        <Link
          href="/stock"
          className="mt-3 block min-h-12 rounded-2xl border-2 border-neutral-300 bg-white p-5 hover:border-neutral-500"
        >
          <span className="block text-lg font-bold">{t("quickStock")}</span>
          <span className="text-neutral-600">{t("quickStockHint")}</span>
        </Link>
        <Link
          href="/stats"
          className="mt-3 block min-h-12 rounded-2xl border-2 border-neutral-300 bg-white p-5 hover:border-neutral-500"
        >
          <span className="block text-lg font-bold">{t("dayStats")}</span>
          <span className="text-neutral-600">{t("dayStatsHint")}</span>
        </Link>
      </section>
    </main>
  );
}
