import {
  ApiClientError,
  cancelTicket,
  createTicket,
  getHealth,
  type ClientErrorCode,
} from "@/lib/api";
import {
  isMemoryOnly,
  moveToFailed,
  putQueued,
  readOutbox,
  removeFromOutbox,
  updateQueued,
  type OutboxContent,
  type OutboxFailure,
  type OutboxItem,
  type WaitReason,
} from "@/lib/outboxStore";
import { loadSession } from "@/lib/session";
import { randomUuid } from "@/lib/uuid";
import type { CreateTicketRequest, StaffProfile, Ticket } from "@/types/api";

export const RETRY_BASE_MS = 1_000;
export const RETRY_CAP_MS = 10_000;
/** Onglet masqué : le retour à l'écran relance l'envoi de toute façon. */
export const RETRY_CAP_HIDDEN_MS = 30_000;
/** Échecs serveur au-delà desquels une demande laisse passer les suivantes. */
export const MAX_BLOCKING_FAILURES = 3;
/** Au-delà, l'associé décide : le client est peut-être parti. */
export const EXPIRY_MS = 30 * 60_000;
/**
 * Contrôle de `/health` tant qu'une demande attend, écran visible : le ticket doit arriver au
 * backstore en moins de 2 s après le retour du serveur, quel que soit le recul atteint.
 */
export const RECOVERY_POLL_MS = 1_000;
const LOCK_WAIT_MS = 15_000;
/** Contrôle après un échec sans réponse : court, la carte affiche encore « Envoi… ». */
const CHECK_TIMEOUT_MS = 3_000;
const CHANNEL = "store-runner:outbox";

/**
 * `queued` : gardée, renvoi automatique. `memory` : idem, mais perdue si l'app est fermée.
 * `cancelled` : l'associé l'a annulée avant la réponse.
 * `stopped` : gardée, la session s'est fermée ou a changé entre-temps.
 */
export type SendOutcome = "sent" | "queued" | "memory" | "failed" | "cancelled" | "stopped";

export interface QueuedRequest extends OutboxItem {
  /**
   * `sending` tant que le premier essai n'a pas échoué. `expired` : ne part plus sans
   * « Renvoyer ». `cancelling` : annulation à confirmer par le serveur.
   */
  phase: "sending" | "waiting" | "expired" | "cancelling";
  /** Cause affichée ; derrière une demande bloquée, celle de cette demande. */
  reason: WaitReason;
  memoryOnly: boolean;
}

export interface OutboxView {
  queued: QueuedRequest[];
  failed: OutboxFailure[];
}

export interface OutboxOptions {
  owner: string;
  onChange: (view: OutboxView) => void;
  /** `ticket` peut être déjà pris ou clos si un essai précédent l'avait créé. */
  onDelivered: (ticket: Ticket, item: OutboxItem) => void;
  onFailed: (failure: OutboxFailure) => void;
  /** Demande annulée ; `ticket` si le serveur en avait créé un. */
  onCancelled: (item: OutboxItem, ticket: Ticket | null) => void;
  /** Annulation refusée : un runner a déjà pris le ticket. */
  onTaken: (item: OutboxItem, ticket: Ticket) => void;
  /** Fin d'une passe où au moins une demande a été livrée ou refusée. */
  onSettled: (result: { failed: boolean }) => void;
}

export interface Outbox {
  send: (
    request: Omit<CreateTicketRequest, "clientRequestId">,
    item: OutboxItem["item"],
  ) => Promise<SendOutcome>;
  /** Déclencheur explicite : retente aussi les demandes en pause après des échecs serveur. */
  flush: () => void;
  /**
   * Le serveur vient de répondre : `navigator.onLine === false` est faux, on l'ignore.
   * Vrai si l'envoi était retenu.
   */
  trustNetwork: () => boolean;
  /**
   * Le serveur répond : relance tout de suite les demandes en attente, y compris en pause, sauf
   * celles déjà réessayées depuis `since`, début de l'appel réussi (`performance.now()`,
   * maintenant par défaut). Sans effet si rien n'attend.
   */
  recover: (since?: number) => void;
  /** Annule une demande en file. Rend le ticket si elle vient d'être livrée : à annuler. */
  cancel: (id: string) => Promise<Ticket | null>;
  /** Renvoie une demande expirée, à l'identique. */
  resend: (id: string) => Promise<void>;
  dismiss: (id: string) => void;
  stop: () => void;
}

export function outboxOwner({ storeId, id }: Pick<StaffProfile, "storeId" | "id">): string {
  return `${storeId}:${id}`;
}

function ownsSession(owner: string): boolean {
  const session = loadSession();
  return session !== null && outboxOwner(session.staff) === owner;
}

/** Refus définitif : renvoyer la même demande donnerait la même réponse. */
function isDefinitive(error: unknown): error is ApiClientError {
  return (
    error instanceof ApiClientError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status) &&
    // 403 d'un proxy : l'API n'a pas vu la demande.
    !(error.status === 403 && error.foreign)
  );
}

function isNetworkError(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 0 && !error.foreign;
}

/** Lecture sans effet. Une page de proxy ou de portail captif ne compte pas comme réponse. */
async function serverAnswers(timeoutMs?: number): Promise<boolean> {
  try {
    return typeof (await getHealth(timeoutMs)).status === "string";
  } catch (error) {
    return error instanceof ApiClientError && error.status > 0 && !error.foreign;
  }
}

/** Plus strict que `serverAnswers` : une erreur de l'API ne prouve pas qu'elle est revenue. */
async function isHealthy(): Promise<boolean> {
  try {
    return typeof (await getHealth(CHECK_TIMEOUT_MS)).status === "string";
  } catch {
    return false;
  }
}

/**
 * Le serveur cherche la clé avant ces contrôles, ou refuse ce corps à chaque fois : aucun
 * ticket n'existe. Un 403 ne prouve rien, le rôle a pu changer depuis le premier essai.
 */
const NO_TICKET_CODES: ClientErrorCode[] = [
  "VARIANT_OUT_OF_STOCK",
  "VARIANT_NOT_FOUND",
  "STORE_NOT_FOUND",
  "VALIDATION_ERROR",
];

function isTicket(value: unknown): value is Ticket {
  if (typeof value !== "object" || value === null) return false;
  const { id, storeId, ticketNumber, status, createdAt, updatedAt } = value as Partial<Ticket>;
  return (
    [id, storeId, ticketNumber].every((x) => typeof x === "number") &&
    [status, createdAt, updatedAt].every((x) => typeof x === "string")
  );
}

function ensureTicket(value: unknown): Ticket {
  if (!isTicket(value)) throw new Error("Malformed ticket");
  return value;
}

const failuresOf = (x: OutboxItem) => x.serverFailures ?? 0;
/** Sortie de l'ordre d'envoi : retentée à son rythme, sans retenir les suivantes. */
const isPaused = (x: OutboxItem) => failuresOf(x) >= MAX_BLOCKING_FAILURES;
/** Une horloge reculée ne doit pas repousser l'essai indéfiniment. */
const isDue = ({ retryAt = 0 }: OutboxItem, now: number) =>
  retryAt <= now || retryAt > now + RETRY_CAP_HIDDEN_MS;
const expiresAt = (x: OutboxItem) => Date.parse(x.resentAt ?? x.createdAt) + EXPIRY_MS;
const isCancelling = (x: OutboxItem) => x.cancelling === true || cancelRequested.has(x.id);
/** Une annulation n'expire jamais. */
const isExpired = (x: OutboxItem) => !isCancelling(x) && Date.now() >= expiresAt(x);

function backoff(failures: number): number {
  const cap = document.visibilityState === "hidden" ? RETRY_CAP_HIDDEN_MS : RETRY_CAP_MS;
  const delay = Math.min(cap, RETRY_BASE_MS * 2 ** Math.min(failures, 10));
  return delay * (0.5 + Math.random() / 2);
}

/** « Annuler » touché : visible tout de suite, avant l'écriture sur l'appareil. */
const cancelRequested = new Set<string>();
/** Tickets reçus : un « Annuler » touché au même instant vise alors le ticket. */
const delivered = new Map<string, Ticket>();
/** Demandes livrées ou masquées : ignorées même si leur suppression a échoué. */
const closedIds = new Set<string>();
let lastOrder = 0;
/** Départ du dernier essai de chaque demande (`performance.now()`). */
const lastPost = new Map<string, number>();

/* ---------- Un seul envoi à la fois par file ---------- */

const tails = new Map<string, Promise<unknown>>();

async function withTabLock<T>(owner: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return task();
  const started: Promise<T>[] = [];
  try {
    await locks.request(
      `${CHANNEL}:${owner}`,
      { signal: AbortSignal.timeout(LOCK_WAIT_MS) },
      () => {
        const run = task();
        started.push(run);
        return run;
      },
    );
  } catch {
    // Verrou refusé, ou gardé par un onglet figé : `clientRequestId` évite le doublon.
  }
  return started[0] ?? task();
}

/** Verrou du module : couvre aussi l'instance précédente (StrictMode, changement de jeton). */
function exclusive<T>(owner: string, task: () => Promise<T>): Promise<T> {
  const run = (tails.get(owner) ?? Promise.resolve()).then(() => withTabLock(owner, task));
  tails.set(
    owner,
    run.catch(() => undefined),
  );
  return run;
}

/* ---------- File d'un employé ---------- */

/** `held` : l'appareil se dit hors ligne, aucun essai avant une preuve que le réseau marche. */
type PassResult = "done" | "retry" | "held" | "halted";

export function startOutbox({
  owner,
  onChange,
  onDelivered,
  onFailed,
  onCancelled,
  onTaken,
  onSettled,
}: OutboxOptions): Outbox {
  let stopped = false;
  let running = false;
  let again = false;
  let forced = false;
  let attempts = 0;
  let ignoreOffline = false;
  let probing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Le serveur répondait à cet instant : les demandes non réessayées depuis peuvent partir. */
  let recoveredAt = -1;
  /** Signal de reprise reçu pendant la passe en cours. */
  let signalled = false;
  let reads = 0;
  let content: OutboxContent = { queued: [], failed: [], complete: true };
  let shown = 0;
  /** Demandes de cette instance dont aucun essai n'a encore échoué. */
  const fresh = new Set<string>();
  const waiters = new Map<string, { stored: boolean; resolve: (o: SendOutcome) => void }>();

  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  const notifyTabs = () => {
    if (!stopped) channel?.postMessage(owner);
  };

  const isHeld = () => navigator.onLine === false && !ignoreOffline;

  const isRecovered = (x: OutboxItem) => (lastPost.get(x.id) ?? 0) <= recoveredAt;
  const waitingItems = () => content.queued.filter((x) => !closedIds.has(x.id) && !isExpired(x));
  /** Une tête déjà réessayée depuis le signal retient encore les suivantes. */
  const needsRecovery = () => {
    if (isHeld()) return false;
    const waiting = waitingItems();
    const head = waiting.find((x) => !isPaused(x));
    return head ? isRecovered(head) : waiting.some(isRecovered);
  };

  const release = (id: string, outcome: SendOutcome) => {
    waiters.get(id)?.resolve(outcome);
    waiters.delete(id);
    fresh.delete(id);
  };
  const releaseAll = (outcome: SendOutcome) => {
    for (const id of [...waiters.keys()]) release(id, outcome);
    fresh.clear();
  };

  const emit = () => {
    if (stopped) return;
    const isOpen = (x: OutboxItem) => !closedIds.has(x.id);
    const queued = content.queued.filter(isOpen);
    const active = queued.filter((x) => !isExpired(x));
    const held = isHeld();
    const headReason =
      active.find((x) => !isPaused(x))?.reason ?? active.find((x) => x.reason)?.reason ?? "network";
    const phaseOf = (x: OutboxItem): QueuedRequest["phase"] => {
      if (isCancelling(x)) return "cancelling";
      if (isExpired(x)) return "expired";
      return fresh.has(x.id) ? "sending" : "waiting";
    };
    const view: OutboxView = {
      queued: queued.map((x) => ({
        ...x,
        phase: phaseOf(x),
        reason: held ? "network" : ((isPaused(x) && x.reason) || headReason),
        memoryOnly: isMemoryOnly(x.id),
      })),
      failed: content.failed.filter(isOpen),
    };
    const size = view.queued.length + view.failed.length;
    if (size > 0 || shown > 0) onChange(view);
    shown = size;

    clearTimeout(expiryTimer);
    const deadlines = active
      .filter((x) => !isCancelling(x))
      .map(expiresAt)
      .filter(Number.isFinite);
    if (deadlines.length > 0) {
      const delay = Math.min(...deadlines) - Date.now();
      expiryTimer = setTimeout(emit, Math.min(EXPIRY_MS, Math.max(0, delay)));
    }
  };

  const read = async (): Promise<OutboxContent> => {
    const version = ++reads;
    const stored = await readOutbox(owner);
    // Lecture incomplète : ce que l'on connaissait déjà reste à envoyer.
    const known = stored.complete ? { queued: [], failed: [] } : content;
    const merge = <T extends OutboxItem>(before: T[], now: T[]): T[] =>
      [...new Map([...before, ...now].map((x) => [x.id, x])).values()]
        .filter((x) => !closedIds.has(x.id))
        .sort((a, b) => a.order - b.order);
    const failed = merge(known.failed, stored.failed);
    const refused = new Set(failed.map((x) => x.id));
    const next: OutboxContent = {
      queued: merge(known.queued, stored.queued).filter((x) => !refused.has(x.id)),
      failed,
      complete: stored.complete,
    };
    for (const { order } of next.queued) lastOrder = Math.max(lastOrder, order);
    for (const { id } of stored.queued) if (closedIds.has(id)) void removeFromOutbox(id);
    // Une lecture plus récente a pu finir avant celle-ci.
    if (version === reads) {
      content = next;
      emit();
    }
    return next;
  };

  /** Retire une demande close ; `closedIds` la masque même si l'écriture échoue. */
  const close = async (id: string) => {
    closedIds.add(id);
    emit();
    await removeFromOutbox(id);
    notifyTabs();
  };

  /**
   * Vide la file dans l'ordre, jusqu'au premier échec passager. Une demande en pause passe
   * après les autres et n'arrête pas la passe ; chacune est essayée une fois au plus.
   */
  const pass = async (): Promise<PassResult> => {
    const retryPaused = forced;
    forced = false;
    const tried = new Set<string>();
    let settled = false;
    let refused = false;
    const halt = (): PassResult => {
      releaseAll("stopped");
      emit();
      return "halted";
    };
    try {
      while (!stopped) {
        const tracked = [...waiters].filter(([, w]) => w.stored).map(([id]) => id);
        const { queued, failed, complete } = await read();
        if (stopped) break;
        for (const id of complete ? tracked : []) {
          // Déjà traitées par un autre onglet.
          if (queued.some((x) => x.id === id)) continue;
          release(id, failed.some((x) => x.id === id) ? "failed" : "sent");
        }
        const now = Date.now();
        const sendable = queued.filter((x) => !tried.has(x.id) && !isExpired(x));
        const next =
          sendable.find((x) => !isPaused(x)) ??
          sendable.find((x) => retryPaused || isDue(x, now) || isRecovered(x));
        if (!next) {
          if (!complete) return "retry";
          attempts = 0;
          return "done";
        }
        if (isHeld()) {
          releaseAll("queued");
          emit();
          return "held";
        }
        if (!ownsSession(owner)) return halt();

        const { id } = next;
        tried.add(id);
        // Écrit avant que le POST parte : au-delà, un ticket existe peut-être.
        const { after: item } = await updateQueued(next, (x) =>
          x.attempted === false && cancelRequested.has(id) ? x : { ...x, attempted: true },
        );
        if (stopped) break;
        // Retirée par un autre onglet, ou annulation locale en cours d'écriture.
        if (!item || item.attempted === false) continue;
        // Synchrone avec la lecture du jeton dans `api.ts` : rien ne s'intercale.
        if (!ownsSession(owner)) return halt();

        lastPost.set(id, performance.now());
        let ticket: Ticket | null = null;
        try {
          ticket = ensureTicket(await createTicket(item.body));
          delivered.set(id, ticket);
          // Une seule transaction : une annulation arrivée pendant l'envoi n'est pas perdue.
          const { after: toCancel } = await updateQueued(item, (x) =>
            isCancelling(x) ? { ...x, attempted: true, cancelling: true } : null,
          );
          if (!toCancel) {
            closedIds.add(id);
            settled = true;
            attempts = 0;
            emit();
            // Touchée juste après l'écriture : `cancel` rend le ticket à annuler.
            if (!cancelRequested.has(id) && ownsSession(owner)) onDelivered(ticket, item);
            release(id, "sent");
            notifyTabs();
            continue;
          }
          if (!ownsSession(owner)) return halt();
          const cancelled = ensureTicket(await cancelTicket(ticket.id, item.body.associateName));
          settled = true;
          attempts = 0;
          if (ownsSession(owner)) onCancelled(item, cancelled);
          await close(id);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 401) return halt();
          if (!isDefinitive(error)) {
            // Un 503 sans en-têtes CORS ou un délai dépassé ressemble à une coupure : seul un
            // contrôle fait maintenant dit si l'API est joignable.
            const isNetwork =
              isNetworkError(error) && (isHeld() || !(await serverAnswers(CHECK_TIMEOUT_MS)));
            const { after } = await updateQueued(item, (x) => {
              const serverFailures = failuresOf(x) + (isNetwork ? 0 : 1);
              const failure: OutboxItem = {
                ...x,
                serverFailures,
                reason: isNetwork ? "network" : "server",
              };
              return isPaused(failure)
                ? { ...failure, retryAt: Date.now() + backoff(serverFailures - 1) }
                : failure;
            });
            if (!isNetwork && (!after || isPaused(after))) {
              release(id, "queued");
              continue;
            }
            // La cause d'abord : la carte ne doit pas afficher la précédente.
            await read();
            releaseAll("queued");
            emit();
            return "retry";
          }

          settled = refused = true;
          attempts = 0;
          const { after } = await updateQueued(item, (x) => x);
          const cancelling = isCancelling(after ?? item);
          if (cancelling && ticket && error.status === 409) {
            if (ownsSession(owner)) onTaken(item, ticket);
            await close(id);
          } else if (cancelling && !ticket && NO_TICKET_CODES.includes(error.code)) {
            if (ownsSession(owner)) onCancelled(item, null);
            await close(id);
          } else {
            const failure: OutboxFailure = { ...item, cancelling, code: error.code };
            await moveToFailed(failure, error.code);
            await read();
            release(id, "failed");
            if (ownsSession(owner)) onFailed(failure);
            notifyTabs();
          }
        }
      }
      return "halted";
    } finally {
      if (settled && ownsSession(owner)) onSettled({ failed: refused });
    }
  };

  const retryLater = () => {
    if (stopped || running || timer !== undefined) return;
    timer = setTimeout(flush, backoff(attempts));
    attempts += 1;
  };

  /** Les demandes en pause gardent leur propre rythme quand le reste de la file est vide. */
  const retryPausedLater = () => {
    if (stopped || running || timer !== undefined) return;
    const dates = content.queued
      .filter((x) => isPaused(x) && !isExpired(x))
      .map((x) => x.retryAt ?? 0);
    if (dates.length === 0) return;
    const delay = Math.min(...dates) - Date.now();
    timer = setTimeout(
      flush,
      Math.min(RETRY_CAP_HIDDEN_MS, Math.max(RETRY_BASE_MS / 2, delay)),
    );
  };

  /** Envoi retenu : `navigator.onLine` peut se tromper, on interroge le serveur de temps en temps. */
  const probeLater = () => {
    if (stopped || running || probing || timer !== undefined) return;
    timer = setTimeout(() => void probe(), backoff(attempts));
    attempts += 1;
  };

  /** Ne touche à aucune demande, et ne change rien à l'écran tant que le serveur se tait. */
  const probe = async () => {
    timer = undefined;
    if (!isHeld()) return flush();
    // File vidée ou expirée entre-temps : le prochain envoi relancera la sonde.
    if (waitingItems().length === 0) return;
    probing = true;
    const answered = await serverAnswers();
    probing = false;
    // Plus retenu : le déclencheur qui a levé l'attente a déjà relancé l'envoi.
    if (stopped || !isHeld()) return;
    if (!answered) return probeLater();
    attempts = 0;
    trustNetwork();
    flushAll();
  };

  /** Le contrôle suivant part sans attendre la réponse : un appel figé ne retarde pas la reprise. */
  const pollLater = () => {
    clearTimeout(pollTimer);
    pollTimer = undefined;
    // Masqué, retenu ou vide : le retour à l'écran, la sonde ou un envoi relancera le contrôle.
    if (stopped || running || isHeld() || document.visibilityState === "hidden") return;
    if (waitingItems().length === 0) return;
    pollTimer = setTimeout(() => void poll(), RECOVERY_POLL_MS * (0.8 + Math.random() / 5));
  };

  const poll = async () => {
    if (isHeld() || document.visibilityState === "hidden" || waitingItems().length === 0) return;
    pollLater();
    const since = performance.now();
    if (await isHealthy()) recover(since);
  };

  const run = async () => {
    let result: PassResult;
    do {
      again = false;
      signalled = false;
      result = await exclusive(owner, pass).catch(() => "retry" as const);
    } while ((again || (signalled && needsRecovery())) && !stopped && result !== "halted");
    running = false;
    if (result === "retry") retryLater();
    if (result === "done") retryPausedLater();
    if (result === "held") probeLater();
    if (result !== "halted") pollLater();
  };

  function flush(): void {
    if (stopped) return;
    clearTimeout(timer);
    clearTimeout(pollTimer);
    timer = undefined;
    // Un déclencheur reçu pendant une passe en relance une autre.
    again = true;
    if (running) return;
    running = true;
    void run();
  }

  function recover(since = performance.now()): void {
    if (stopped) return;
    recoveredAt = Math.max(recoveredAt, since);
    if (running) signalled = true;
    else if (needsRecovery()) flush();
  }

  const flushAll = () => {
    forced = true;
    flush();
  };
  const trustNetwork = () => {
    if (!isHeld()) return false;
    ignoreOffline = true;
    emit();
    return true;
  };
  const onOnline = () => {
    ignoreOffline = false;
    attempts = 0;
    flushAll();
  };
  const onOffline = () => {
    ignoreOffline = false;
    emit();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") flushAll();
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);
  if (channel) {
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data !== owner) return;
      // L'onglet d'origine envoie ; celui-ci prend le relais s'il est fermé.
      void read().then(({ queued }) => {
        if (queued.length > 0) retryLater();
      });
    };
  }

  void read();
  flushAll();

  return {
    send: async (request, item) => {
      const id = randomUuid();
      lastOrder = Math.max(Date.now(), lastOrder + 1);
      const entry: OutboxItem = {
        id,
        owner,
        order: lastOrder,
        createdAt: new Date().toISOString(),
        body: { ...request, clientRequestId: id },
        item,
        attempted: false,
      };
      fresh.add(id);
      const outcome = new Promise<SendOutcome>((resolve) => {
        waiters.set(id, { stored: false, resolve });
      });
      const durable = await putQueued(entry);
      const waiter = waiters.get(id);
      if (waiter) waiter.stored = true;
      notifyTabs();
      void read();
      flush();
      const result = await outcome;
      return result === "queued" && !durable ? "memory" : result;
    },
    flush: flushAll,
    trustNetwork,
    recover,
    cancel: async (id) => {
      const known = content.queued.find((x) => x.id === id);
      if (!known) return delivered.get(id) ?? null;
      cancelRequested.add(id);
      release(id, "cancelled");
      emit();
      const { before, after } = await updateQueued(known, (x) =>
        x.attempted === false ? null : { ...x, cancelling: true, retryAt: undefined },
      );
      if (after) {
        notifyTabs();
        await read();
        flush();
        return null;
      }
      if (!before) {
        // Livrée, refusée ou retirée entre-temps : la lecture montre ce qu'il en reste.
        await read();
        return delivered.get(id) ?? null;
      }
      closedIds.add(id);
      emit();
      notifyTabs();
      if (ownsSession(owner)) onCancelled(before, null);
      return null;
    },
    resend: async (id) => {
      const known = content.queued.find((x) => x.id === id);
      if (!known) return;
      await updateQueued(known, (x) =>
        isCancelling(x)
          ? x
          : {
              ...x,
              resentAt: new Date().toISOString(),
              serverFailures: 0,
              retryAt: undefined,
              reason: undefined,
            },
      );
      fresh.add(id);
      notifyTabs();
      await read();
      flush();
    },
    dismiss: (id) => {
      closedIds.add(id);
      emit();
      void removeFromOutbox(id).then(notifyTabs);
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      channel?.close();
      releaseAll("stopped");
    },
  };
}
