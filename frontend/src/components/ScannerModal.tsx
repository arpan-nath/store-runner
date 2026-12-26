"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useApp } from "@/components/AppProviders";
import { useDialog } from "@/hooks/useDialog";
import { startCameraScan, type CameraFailure } from "@/lib/barcode";
import type { MessageKey } from "@/lib/i18n";

/** `paused` : un code a été lu, la caméra est coupée. */
type CameraState = "starting" | "scanning" | "paused" | CameraFailure;

const MESSAGE: Record<CameraState, MessageKey> = {
  starting: "scanStarting",
  scanning: "scanAim",
  paused: "scanAim",
  unsupported: "scanUnsupported",
  denied: "scanDenied",
  noCamera: "scanNoCamera",
};

export function ScannerModal({
  onCode,
  onClose,
}: {
  /** Recherche le code ; la vue parente ferme la fenêtre en cas de succès. */
  onCode: (code: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useApp();
  const { panelRef, handleKeyDown } = useDialog(onClose);
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState<CameraState>("starting");
  const [attempt, setAttempt] = useState(0);
  const [code, setCode] = useState("");
  const [searching, setSearching] = useState(false);
  const inFlight = useRef(false);

  const submit = async (value: string) => {
    if (!value.trim() || inFlight.current) return;
    inFlight.current = true;
    setSearching(true);
    try {
      await onCode(value.trim());
    } finally {
      inFlight.current = false;
      setSearching(false);
    }
    // Toujours ouvert (code inconnu) : la saisie suivante remplace la précédente.
    inputRef.current?.select();
  };

  // Conservé dans une ref : un nouveau rendu du parent ne doit pas relancer la caméra.
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    return startCameraScan({
      video,
      onScanning: () => setCamera("scanning"),
      onCode: (value) => {
        setCamera("paused");
        setCode(value);
        void submitRef.current(value);
      },
      onFailure: setCamera,
    });
  }, [attempt]);

  const live = camera === "starting" || camera === "scanning";
  const manualOnly = !live && camera !== "paused";

  useEffect(() => {
    if (manualOnly) inputRef.current?.focus();
  }, [manualOnly]);

  const handlePanelKeyDown = (event: KeyboardEvent) => {
    handleKeyDown(event);
    // Douchette utilisée caméra ouverte : ses frappes doivent atteindre le champ.
    const typing = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (typing && event.target === panelRef.current) inputRef.current?.focus();
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(code);
  };

  // Marge basse sur mobile : le message « Article introuvable » ne doit pas couvrir le champ.
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 sm:items-center"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="scanner-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handlePanelKeyDown}
        className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] text-neutral-900 outline-none sm:rounded-2xl sm:pb-4"
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 id="scanner-title" className="text-xl font-extrabold">
            {t("scanTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="grid size-12 place-items-center rounded-lg text-3xl hover:bg-neutral-100"
          >
            <span aria-hidden>×</span>
          </button>
        </div>

        <video
          ref={videoRef}
          muted
          playsInline
          aria-hidden
          className={`mb-3 aspect-[4/3] max-h-[45dvh] w-full rounded-xl bg-neutral-900 object-cover ${
            live ? "" : "hidden"
          }`}
        />
        <p
          role="status"
          className={
            manualOnly
              ? "mb-3 rounded-xl bg-amber-100 px-4 py-3 font-medium text-amber-950"
              : "mb-3 font-medium text-neutral-700"
          }
        >
          {t(searching ? "scanSearching" : MESSAGE[camera])}
        </p>
        {!live && camera !== "unsupported" && !searching && (
          <button
            type="button"
            onClick={() => {
              setCamera("starting");
              setAttempt((n) => n + 1);
            }}
            className="mb-3 min-h-13 w-full rounded-xl border-2 border-neutral-800 font-bold"
          >
            {t("scanAgain")}
          </button>
        )}

        <form onSubmit={handleSubmit}>
          <label htmlFor="scan-code" className="mb-1 block font-semibold">
            {t("scanCode")}
          </label>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              id="scan-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              className="min-h-13 min-w-0 flex-1 rounded-xl border-2 border-neutral-300 px-4 text-base"
            />
            <button
              type="submit"
              disabled={searching || !code.trim()}
              className="min-h-13 rounded-xl bg-blue-700 px-4 font-bold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {t("scanSubmit")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
