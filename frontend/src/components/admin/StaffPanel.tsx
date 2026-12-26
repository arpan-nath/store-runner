"use client";

import { useState, type FormEvent } from "react";
import {
  FormActions,
  FormError,
  LoadFailure,
  secondaryButton,
  SelectField,
  TextField,
} from "@/components/admin/fields";
import { useApp } from "@/components/AppProviders";
import { useAuth, useStaff } from "@/components/AuthProvider";
import { Loading } from "@/components/ui";
import { useStaffList } from "@/hooks/useStaffList";
import { useSubmit } from "@/hooks/useSubmit";
import { isValidPin, MAX_PIN_LENGTH, staffPatch, type StaffDraft } from "@/lib/admin";
import { createStaff, updateStaff } from "@/lib/api";
import { roleLabel, type MessageKey } from "@/lib/i18n";
import { MAX_LABEL_LENGTH } from "@/lib/storage";
import type { StaffMember, StaffRole } from "@/types/api";

const ROLES: readonly StaffRole[] = ["ASSOCIATE", "RUNNER", "MANAGER"];

export function StaffPanel() {
  const { t } = useApp();
  const { members, failed, refresh } = useStaffList();
  const [adding, setAdding] = useState(false);

  return (
    <>
      {adding ? (
        <StaffForm
          onDone={() => {
            setAdding(false);
            void refresh();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="min-h-13 rounded-xl bg-blue-700 px-4 font-bold text-white hover:bg-blue-800"
        >
          {t("staffAdd")}
        </button>
      )}

      {failed && <LoadFailure message={t("staffFailed")} onRetry={() => void refresh()} />}
      {!members ? (
        !failed && <Loading />
      ) : members.length === 0 ? (
        <p className="py-10 text-center text-neutral-600">{t("staffEmpty")}</p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white px-4">
          {members.map((member) => (
            <StaffRow key={member.id} member={member} onChanged={() => void refresh()} />
          ))}
        </ul>
      )}
    </>
  );
}

function StaffRow({ member, onChanged }: { member: StaffMember; onChanged: () => void }) {
  const { locale, t, toast } = useApp();
  const { refreshStaff } = useAuth();
  const self = useStaff();
  const { busy, error, clearError, submit } = useSubmit();
  const [editing, setEditing] = useState(false);
  const { id, name, role, isActive } = member;

  const handleChanged = () => {
    onChanged();
    // Le manager a modifié sa propre fiche : l'en-tête et ses droits doivent suivre.
    if (id === self.id) void refreshStaff();
  };

  const toggleActive = async () => {
    if (await submit(() => updateStaff(id, { isActive: !isActive }))) {
      toast("success", t("staffUpdated", { name }));
      handleChanged();
    }
  };

  return (
    <li aria-label={name} className="flex flex-col gap-3 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className={`min-w-40 flex-1 ${isActive ? "" : "opacity-60"}`}>
          <p className="text-lg font-bold break-words">{name}</p>
          <p className="text-sm text-neutral-600">{roleLabel(locale, role)}</p>
        </div>
        <span
          className={`rounded-md px-2 py-1 text-xs font-bold ${
            isActive ? "bg-emerald-100 text-emerald-900" : "bg-neutral-200 text-neutral-800"
          }`}
        >
          {t(isActive ? "staffActive" : "staffInactive")}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            aria-expanded={editing}
            aria-label={t("editItem", { name })}
            onClick={() => {
              clearError();
              setEditing((value) => !value);
            }}
            className={secondaryButton}
          >
            {t("edit")}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={t(isActive ? "staffDeactivateItem" : "staffActivateItem", { name })}
            onClick={() => void toggleActive()}
            className={secondaryButton}
          >
            {t(isActive ? "staffDeactivate" : "staffActivate")}
          </button>
        </div>
      </div>
      <FormError code={error} />
      {editing && (
        <StaffForm
          member={member}
          onDone={() => {
            setEditing(false);
            handleChanged();
          }}
          onCancel={() => setEditing(false)}
        />
      )}
    </li>
  );
}

/** Création sans `member`, modification sinon. */
function StaffForm({
  member,
  onDone,
  onCancel,
}: {
  member?: StaffMember;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { locale, t, toast } = useApp();
  const { busy, error, clearError, submit } = useSubmit();
  const [invalid, setInvalid] = useState<MessageKey | null>(null);
  const [draft, setDraft] = useState<StaffDraft>({
    name: member?.name ?? "",
    role: member?.role ?? "ASSOCIATE",
    pin: "",
  });
  const update = (patch: Partial<StaffDraft>) => {
    setInvalid(null);
    clearError();
    setDraft((current) => ({ ...current, ...patch }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) {
      setInvalid("staffNameRequired");
      return;
    }
    if (!isValidPin(draft.pin) && !(member && draft.pin === "")) {
      setInvalid("staffPinInvalid");
      return;
    }
    if (member) {
      const patch = staffPatch(member, draft);
      if (Object.keys(patch).length === 0) {
        onCancel();
        return;
      }
      if (!(await submit(() => updateStaff(member.id, patch)))) return;
    } else if (!(await submit(() => createStaff({ name, role: draft.role, pin: draft.pin })))) {
      return;
    }
    toast("success", t(member ? "staffUpdated" : "staffCreated", { name }));
    onDone();
  };

  return (
    <form
      noValidate
      aria-label={member ? t("editItem", { name: member.name }) : t("staffAdd")}
      onSubmit={(event) => void handleSubmit(event)}
      className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-neutral-50 p-4"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField
          label={t("staffName")}
          value={draft.name}
          maxLength={MAX_LABEL_LENGTH}
          onChange={(name) => update({ name })}
        />
        <SelectField
          label={t("staffRole")}
          value={draft.role}
          onChange={(value) => {
            const role = ROLES.find((known) => known === value);
            if (role) update({ role });
          }}
        >
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {roleLabel(locale, role)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t(member ? "staffNewPin" : "pin")}
          value={draft.pin}
          inputMode="numeric"
          maxLength={MAX_PIN_LENGTH}
          placeholder={t("staffPinHint")}
          onChange={(pin) => update({ pin })}
        />
      </div>
      <FormError message={invalid && t(invalid)} code={error} />
      <FormActions busy={busy} onCancel={onCancel} />
    </form>
  );
}
