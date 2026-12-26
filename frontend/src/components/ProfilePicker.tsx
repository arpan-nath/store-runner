"use client";

import { useId, useState } from "react";
import { useApp } from "@/components/AppProviders";
import { zoneLabel } from "@/lib/i18n";
import { FLOOR_ZONES, MAX_LABEL_LENGTH, PRESET_NAMES } from "@/lib/storage";

const chip = (selected: boolean) =>
  `min-h-12 rounded-xl border-2 px-4 text-base font-semibold ${
    selected
      ? "border-blue-700 bg-blue-700 text-white"
      : "border-neutral-300 bg-white text-neutral-900 hover:border-neutral-500"
  }`;

export function ProfilePicker({ withZone = true }: { withZone?: boolean }) {
  const { profile, updateProfile, locale, t } = useApp();
  const inputId = useId();
  const isPreset = PRESET_NAMES.some((name) => name === profile.name);
  /** `null` : le champ reflète le profil ; sinon, saisie en cours. */
  const [draft, setDraft] = useState<string | null>(null);

  // Enregistré à la validation, pas à chaque frappe : une saisie partielle
  // suffirait sinon à fermer ce sélecteur sur /floor et /runner.
  const commit = () => {
    const name = draft?.trim();
    if (name) updateProfile({ name });
    setDraft(null);
  };

  return (
    <div className="flex flex-col gap-6 text-neutral-900">
      <fieldset>
        <legend className="mb-2 font-bold">{t("firstName")}</legend>
        <div className="flex flex-wrap gap-2">
          {PRESET_NAMES.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={profile.name === name}
              onClick={() => {
                setDraft(null);
                updateProfile({ name });
              }}
              className={chip(profile.name === name)}
            >
              {name}
            </button>
          ))}
        </div>
        <label htmlFor={inputId} className="mt-3 mb-1 block text-sm font-medium text-neutral-600">
          {t("otherName")}
        </label>
        <input
          id={inputId}
          type="text"
          value={draft ?? (isPreset ? "" : profile.name)}
          maxLength={MAX_LABEL_LENGTH}
          autoComplete="given-name"
          enterKeyHint="done"
          placeholder={t("otherNamePlaceholder")}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className="min-h-12 w-full max-w-sm rounded-xl border-2 border-neutral-300 bg-white px-4 text-base"
        />
      </fieldset>

      {withZone && (
        <fieldset>
          <legend className="mb-2 font-bold">{t("floorZone")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {FLOOR_ZONES.map((zone) => (
              <button
                key={zone}
                type="button"
                aria-pressed={profile.zone === zone}
                onClick={() => updateProfile({ zone })}
                className={`${chip(profile.zone === zone)} min-h-14`}
              >
                {zoneLabel(locale, zone)}
              </button>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
