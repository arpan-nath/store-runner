import {
  ApiClientError,
  cancelByClientRequest,
  createTicket,
  getHealth,
} from "@/lib/api";
import { claimedStatusIn, requestKey } from "@/lib/domain";
import {
  isMemoryOnly,
  moveToFailed,
  putCancellation,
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
import type {
  CancelByClientRequestResponse,
  CreateTicketRequest,
  StaffProfile,
  Ticket,
  TicketStatus,
} from "@/types/api";

export const RETRY_BASE_MS = 1_000;
export const RETRY_CAP_MS = 10_000;
/** Onglet masqué : le retour à l'écran relance l'envoi de toute façon. */
export const RETRY_CAP_HIDDEN_MS = 30_000;
/** Échecs serveur au-delà desquels une demande laisse passer les suivantes. */
export const MAX_BLOCKING_FAILURES = 3;
/**
 * Au-delà, plus d'essai automatique, l'associé décide : le client est peut-être parti. Vaut
 * pour une demande comme pour une annulation, chacune depuis son propre départ.
 */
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
 * `cancelled` : annulée avant la réponse, ici ou depuis un autre écran.
 * `stopped` : gardée, la session s'est fermée ou a changé entre-temps.
 */
export type SendOutcome = "sent" | "queued" | "memory" | "failed" | "cancelled" | "stopped";

export interface QueuedRequest extends OutboxItem {
  /**
   * `sending` tant que le premier essai n'a pas échoué. `expired` : ne part plus sans
   * « Renvoyer ». `cancelling` : annulation à confirmer par le serveur. `unconfirmed` :
   * annulation expirée ou refusée, ne part plus sans « Réessayer ».
   */
  phase: "sending" | "waiting" | "expired" | "cancelling" | "unconfirmed";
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
  /** Ticket reçu en réponse alors que son annulation reste à confirmer. */
  onTicket: (ticket: Ticket) => void;
  /** Annulation refusée : un runner a déjà pris le ticket. `status` si le serveur le donne. */
  onTaken: (item: OutboxItem, status: TicketStatus | null) => void;
  /** L'annulation n'est plus réessayée toute seule. */
  onUnconfirmed: (item: OutboxItem) => void;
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
  /** Annule une demande en file, même si elle vient d'être livrée. */
  cancel: (id: string) => Promise<void>;
  /** Annule un ticket affiché, par la clé de sa demande. Sans effet s'il n'en a pas. */
  cancelDelivered: (ticket: Ticket, item: OutboxItem["item"]) => Promise<void>;
  /** Tickets reçus par REST ou WebSocket : règle les demandes de même clé. */
  observe: (tickets: readonly Ticket[]) => void;
  /** Renvoie à l'identique une demande expirée ou une annulation non confirmée. */
  resend: (id: string) => Promise<void>;
  /** Masque un échec ou une annulation non confirmée. */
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

/** Un proxy peut répondre 200 avec autre chose : l'annulation n'est alors pas confirmée. */
function ensureCancelled(value: CancelByClientRequestResponse): Ticket | null {
  const { outcome, ticket } = (value ?? {}) as Partial<CancelByClientRequestResponse>;
  if (outcome === "CANCELLED_BEFORE_CREATION") return null;
  if (outcome !== "CANCELLED") throw new Error("Malformed cancellation");
  return ensureTicket(ticket);
}

const failuresOf = (x: OutboxItem) => x.serverFailures ?? 0;
/** Sortie de l'ordre d'envoi : retentée à son rythme, sans retenir les suivantes. */
const isPaused = (x: OutboxItem) => failuresOf(x) >= MAX_BLOCKING_FAILURES;
/** Une horloge reculée ne doit pas repousser l'essai indéfiniment. */
const isDue = ({ retryAt = 0 }: OutboxItem, now: number) =>
  retryAt <= now || retryAt > now + RETRY_CAP_HIDDEN_MS;
const isCancelling = (x: OutboxItem) => x.cancelling === true || cancelRequested.has(x.id);
const expiresAt = (x: OutboxItem) => {
  // « Annuler » touché, pas encore écrit : son délai n'a pas commencé.
  if (isCancelling(x) && !x.cancelRequestedAt) return Infinity;
  return Date.parse(x.resentAt ?? x.cancelRequestedAt ?? x.createdAt) + EXPIRY_MS;
};
/** Ne part plus toute seule : l'associé décide. */
const isExpired = (x: OutboxItem) => x.refusal !== undefined || Date.now() >= expiresAt(x);

/**
 * La demande devient son annulation : même ligne, même clé, donc plus aucun POST possible. Une
 * annulation d'une version précédente reçoit ici son délai.
 */
function toCancellation(x: OutboxItem): OutboxItem {
  if (x.cancelling && x.cancelRequestedAt) return x;
  return {
    ...x,
    attempted: true,
    cancelling: true,
    cancelRequestedAt: new Date().toISOString(),
    resentAt: undefined,
    serverFailures: 0,
    retryAt: undefined,
    reason: undefined,
  };
}

/** Une demande close ne masque pas l'annulation, ajoutée ensuite, du ticket qu'elle a créé. */
const closedKey = (x: OutboxItem) =>
  x.cancelling ? `${x.id}|${x.cancelRequestedAt ?? ""}` : x.id;

function backoff(failures: number): number {
  const cap = document.visibilityState === "hidden" ? RETRY_CAP_HIDDEN_MS : RETRY_CAP_MS;
  const delay = Math.min(cap, RETRY_BASE_MS * 2 ** Math.min(failures, 10));
  return delay * (0.5 + Math.random() / 2);
}

/** « Annuler » touché : visible tout de suite, avant l'écriture sur l'appareil. */
const cancelRequested = new Set<string>();
/** Demandes livrées : un « Annuler » touché au même instant les annule sur le serveur. */
const delivered = new Map<string, OutboxItem>();
/** Annulations confirmées : définitif, rien ne peut plus partir avec cette clé. */
const cancelledIds = new Set<string>();
/** Annulations lues sur l'appareil ou signalées par un autre onglet : un POST tardif reste muet. */
const cancelSeen = new Set<string>();
/** Lignes closes ou masquées (`closedKey`) : ignorées même si leur suppression a échoué. */
const closedKeys = new Set<string>();
const isClosed = (x: OutboxItem) => cancelledIds.has(x.id) || closedKeys.has(closedKey(x));
/** Annulations non confirmées déjà signalées. */
const warned = new Set<string>();
let lastOrder = 0;
/** Départ du dernier essai, demande ou annulation, (`performance.now()`). */
const lastPost = new Map<string, number>();

/**
 * Fin d'un envoi d'annulation. `retry` : reste en file et retient les suivantes. `paused` : reste
 * en file, sans les retenir. `halted` : session fermée.
 */
type CancelResult = "confirmed" | "refused" | "retry" | "paused" | "halted";
/** Annulations en vol, par clé : l'envoi direct et la passe ne se doublent pas. */
const cancelFlights = new Map<string, Promise<CancelResult>>();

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

/**
 * Ordonne les créations ; une annulation part sans l'attendre (`cancelNow`).
 * Verrou du module : couvre aussi l'instance précédente (StrictMode, changement de jeton).
 */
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
  onTicket,
  onTaken,
  onUnconfirmed,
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
  /** Tickets vus par REST ou WebSocket, par clé de demande. */
  const arrived = new Map<string, Ticket>();
  const settling = new Set<string>();
  /** Annulations en vol dont cette instance attend la fin. */
  const followed = new Set<string>();
  const waiters = new Map<string, { stored: boolean; resolve: (o: SendOutcome) => void }>();

  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  const notifyTabs = () => {
    if (!stopped) channel?.postMessage(owner);
  };
  /**
   * Donne la clé aux autres onglets : la ligne peut être effacée avant qu'ils l'aient relue, et
   * leur POST en vol annoncerait un envoi.
   */
  const announceCancellation = (id: string) => {
    if (!stopped) channel?.postMessage({ owner, cancelling: id });
  };

  const isHeld = () => navigator.onLine === false && !ignoreOffline;

  const isRecovered = (x: OutboxItem) => (lastPost.get(x.id) ?? 0) <= recoveredAt;
  const waitingItems = () => content.queued.filter((x) => !isClosed(x) && !isExpired(x));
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
    const isOpen = (x: OutboxItem) => !isClosed(x);
    const queued = content.queued.filter(isOpen);
    const active = queued.filter((x) => !isExpired(x));
    const held = isHeld();
    const headReason =
      active.find((x) => !isPaused(x))?.reason ?? active.find((x) => x.reason)?.reason ?? "network";
    const phaseOf = (x: OutboxItem): QueuedRequest["phase"] => {
      if (isCancelling(x)) return isExpired(x) ? "unconfirmed" : "cancelling";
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

    for (const x of queued) {
      const key = `${closedKey(x)}|${x.resentAt ?? ""}`;
      if (!isCancelling(x) || !isExpired(x) || warned.has(key) || !ownsSession(owner)) continue;
      warned.add(key);
      onUnconfirmed(x);
    }

    clearTimeout(expiryTimer);
    const deadlines = active.map(expiresAt).filter(Number.isFinite);
    if (deadlines.length > 0) {
      const delay = Math.min(...deadlines) - Date.now();
      expiryTimer = setTimeout(emit, Math.min(EXPIRY_MS, Math.max(0, delay)));
    }
  };

  const read = async (): Promise<OutboxContent> => {
    const version = ++reads;
    const stored = await readOutbox(owner);
    // Annulations d'une version précédente : leur délai part de cette lecture.
    const adopted = await Promise.all(
      stored.queued.map(async (x) =>
        x.cancelling && !x.cancelRequestedAt ? (await updateQueued(x, toCancellation)).after : x,
      ),
    );
    stored.queued = adopted.filter((x) => x !== null);
    // Lecture incomplète : ce que l'on connaissait déjà reste à envoyer.
    const known = stored.complete ? { queued: [], failed: [] } : content;
    const merge = <T extends OutboxItem>(before: T[], now: T[]): T[] =>
      [...new Map([...before, ...now].map((x) => [x.id, x])).values()]
        .filter((x) => !isClosed(x))
        .sort((a, b) => a.order - b.order);
    const failed = merge(known.failed, stored.failed);
    const refused = new Set(failed.map((x) => x.id));
    const next: OutboxContent = {
      queued: merge(known.queued, stored.queued).filter(
        (x) => x.cancelling || !refused.has(x.id),
      ),
      failed,
      complete: stored.complete,
    };
    for (const { order } of next.queued) lastOrder = Math.max(lastOrder, order);
    for (const x of stored.queued) {
      if (x.cancelling) cancelSeen.add(x.id);
      if (isClosed(x)) void removeFromOutbox(x.id);
      else followCancellation(x.id);
    }
    // Une lecture plus récente a pu finir avant celle-ci.
    if (version === reads) {
      content = next;
      emit();
      settleArrived();
    }
    return next;
  };

  /** Retire une ligne close ; `closedKeys` la masque même si l'écriture échoue. */
  const close = async (item: OutboxItem) => {
    closedKeys.add(item.id).add(closedKey(item));
    emit();
    await removeFromOutbox(item.id);
    notifyTabs();
  };

  /** Annulation confirmée, par sa réponse ou par le ticket : annoncée une seule fois. */
  const confirmCancelled = async (item: OutboxItem, ticket: Ticket | null) => {
    if (!cancelledIds.has(item.id)) {
      cancelledIds.add(item.id);
      if (ownsSession(owner)) onCancelled(item, ticket);
    }
    release(item.id, "cancelled");
    await close(item);
  };

  /** Ligne déjà supprimée. La réponse du POST et le WebSocket se doublent : une seule annonce. */
  const deliver = (received: Ticket, item: OutboxItem) => {
    const { id } = item;
    const isFirst = !closedKeys.has(id);
    delivered.set(id, item);
    closedKeys.add(id);
    emit();
    const latest = arrived.get(id);
    const ticket = latest?.status === "CANCELLED" ? latest : received;
    // Touchée juste après la suppression : `cancel` met l'annulation en file.
    if (isFirst && !cancelRequested.has(id) && ownsSession(owner)) onDelivered(ticket, item);
    release(id, "sent");
    notifyTabs();
  };

  /**
   * Un ticket de même clé prouve que la demande est arrivée : elle quitte la file. Son
   * annulation y reste, sauf si le ticket est `CANCELLED`, ce qui la confirme. La transaction
   * tranche : une annulation écrite par un autre onglet n'est pas effacée.
   */
  const settle = async (known: OutboxItem, ticket: Ticket) => {
    const isCancelled = ticket.status === "CANCELLED";
    const { before, after } = await updateQueued(known, (x) =>
      isCancelling(x) && !isCancelled ? x : null,
    );
    if (after) return;
    const item = before ?? known;
    if (isCancelling(item) && isCancelled) await confirmCancelled(item, ticket);
    else if (before || waiters.has(item.id)) deliver(ticket, item);
    // Retirée par un autre onglet, qui l'a annoncée.
    else await read();
  };

  function settleArrived(): void {
    if (stopped) return;
    for (const x of content.queued) {
      const ticket = arrived.get(x.id);
      if (!ticket || settling.has(x.id) || isClosed(x)) continue;
      if (isCancelling(x) && ticket.status !== "CANCELLED") continue;
      settling.add(x.id);
      void settle(x, ticket).finally(() => settling.delete(x.id));
    }
  }

  /** Échec passager, compté ou non selon que l'API est joignable. */
  const recordFailure = async (item: OutboxItem, error: unknown) => {
    // Un 503 sans en-têtes CORS ou un délai dépassé ressemble à une coupure : seul un
    // contrôle fait maintenant dit si l'API est joignable.
    const isNetwork =
      isNetworkError(error) && (isHeld() || !(await serverAnswers(CHECK_TIMEOUT_MS)));
    const { after } = await updateQueued(item, (x) => {
      // Annulée pendant le POST : cet échec n'est pas celui de l'annulation.
      if (!item.cancelling && isCancelling(x)) return toCancellation(x);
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
    return { isNetwork, after };
  };

  const attemptCancellation = async (item: OutboxItem): Promise<CancelResult> => {
    const { id } = item;
    lastPost.set(id, performance.now());
    let ticket: Ticket | null;
    try {
      ticket = ensureCancelled(await cancelByClientRequest(id));
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) return "halted";
      // Confirmée entre-temps par le ticket, ou par le 409 de la création.
      if (cancelledIds.has(id)) return "confirmed";
      if (!isDefinitive(error)) {
        const { isNetwork, after } = await recordFailure(item, error);
        return isNetwork || (after && !isPaused(after)) ? "retry" : "paused";
      }
      if (error.code === "TICKET_ALREADY_CLAIMED") {
        if (ownsSession(owner)) onTaken(item, claimedStatusIn(error.message));
        await close(item);
      } else {
        await updateQueued(item, (x) => ({ ...x, refusal: error.code }));
        notifyTabs();
      }
      return "refused";
    }
    await confirmCancelled(item, ticket);
    return "confirmed";
  };

  /**
   * L'appel part avant tout `await` : l'appelant vérifie la session et `cancelFlights` juste
   * avant, sans que rien ne s'intercale.
   */
  const sendCancellation = (item: OutboxItem): Promise<CancelResult> => {
    const flight = attemptCancellation(item)
      .catch((): CancelResult => "retry")
      .finally(() => cancelFlights.delete(item.id));
    cancelFlights.set(item.id, flight);
    return flight;
  };

  /**
   * La passe saute une annulation en vol. À la fin de l'envoi, celle qui reste en file retrouve
   * un essai prévu, même si l'instance qui l'a envoyée s'est arrêtée.
   */
  function followCancellation(id: string): void {
    const flight = cancelFlights.get(id);
    if (!flight || stopped || followed.has(id)) return;
    followed.add(id);
    const since = performance.now();
    void flight.then(async (result) => {
      followed.delete(id);
      await read();
      if (stopped || result === "halted") return;
      if (result === "confirmed" || result === "refused") recover(since);
      retryRemaining();
      pollLater();
    });
  }

  /**
   * Annulation déjà écrite sur l'appareil : part tout de suite, sans attendre la file ni le POST
   * en vol. Le serveur tranche ; un échec revient aux règles de la file.
   */
  const cancelNow = (item: OutboxItem) => {
    if (stopped || isClosed(item)) return;
    // Retenue ou expirée, ou autre session : la passe applique ses règles.
    if (isHeld() || isExpired(item) || !ownsSession(owner)) return flush();
    if (!cancelFlights.has(item.id)) {
      void sendCancellation(item).then((result) => {
        if (result !== "confirmed" && result !== "refused") return;
        if (ownsSession(owner)) onSettled({ failed: result === "refused" });
      });
    }
    followCancellation(item.id);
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
        const sendable = queued.filter(
          (x) =>
            !tried.has(x.id) &&
            !cancelFlights.has(x.id) &&
            !isExpired(x) &&
            (isCancelling(x) || !arrived.has(x.id)),
        );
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
          isCancelling(x) ? x : { ...x, attempted: true },
        );
        if (stopped) break;
        if (!item) continue; // Retirée entre-temps.
        // Rien ne s'intercale jusqu'au POST : il ne part jamais après « Annuler ». L'annulation
        // en cours d'écriture partira d'elle-même (`cancelNow`).
        if (!item.cancelling && (isCancelling(item) || arrived.has(id))) continue;
        if (item.cancelling && (cancelFlights.has(id) || isClosed(item))) continue;
        // Synchrone avec la lecture du jeton dans `api.ts` : rien ne s'intercale.
        if (!ownsSession(owner)) return halt();

        if (item.cancelling) {
          const result = await sendCancellation(item);
          if (result === "halted") return halt();
          if (result === "paused") continue;
          if (result === "retry") {
            await read();
            releaseAll("queued");
            emit();
            return "retry";
          }
          settled = true;
          attempts = 0;
          if (result === "refused") refused = true;
          continue;
        }

        lastPost.set(id, performance.now());
        try {
          const ticket = ensureTicket(await createTicket(item.body));
          // Une seule transaction : une annulation arrivée pendant l'envoi n'est pas perdue.
          const { before, after: cancellation } = await updateQueued(item, (x) =>
            isCancelling(x) ? toCancellation(x) : null,
          );
          settled = true;
          attempts = 0;
          if (cancelledIds.has(id) || (!before && cancelSeen.has(id))) {
            // L'annulation, plus rapide que cette réponse, est déjà réglée et annoncée.
            release(id, "cancelled");
          } else if (!cancellation) {
            deliver(ticket, item);
          } else if (ticket.status === "CANCELLED") {
            await confirmCancelled(cancellation, ticket);
          } else {
            if (ownsSession(owner)) onTicket(ticket);
            tried.delete(id); // L'annulation part au tour suivant.
          }
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 401) return halt();
          if (!isDefinitive(error)) {
            const { isNetwork, after } = await recordFailure(item, error);
            const isConverted = after?.cancelling === true;
            if (isConverted) tried.delete(id);
            if (!isNetwork && (isConverted || !after || isPaused(after))) {
              release(id, "queued");
              continue;
            }
            // La cause d'abord : la carte ne doit pas afficher la précédente.
            await read();
            releaseAll("queued");
            emit();
            return "retry";
          }

          settled = true;
          attempts = 0;
          if (error.code === "REQUEST_CANCELLED") {
            // Déjà annulée : c'est le résultat voulu, rien à signaler sauf un tap en attente.
            if (cancelRequested.has(id)) {
              await confirmCancelled(item, null);
            } else {
              cancelledIds.add(id);
              release(id, "cancelled");
              await close(item);
            }
          } else if (!cancelRequested.has(id) && (await moveToFailed(item, error.code))) {
            refused = true;
            const failure: OutboxFailure = { ...item, code: error.code };
            await read();
            release(id, "failed");
            if (ownsSession(owner)) onFailed(failure);
            notifyTabs();
          } else {
            // Annulée pendant le POST. Un refus ne prouve pas qu'aucun essai n'a créé de ticket.
            await updateQueued(item, (x) => (isCancelling(x) ? toCancellation(x) : x));
            tried.delete(id);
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

  /** Rien d'autre à envoyer : une annulation dont l'envoi direct a échoué garde un essai prévu. */
  const retryRemaining = () => {
    const isLeft = (x: OutboxItem) =>
      x.cancelling && !isPaused(x) && !cancelFlights.has(x.id);
    if (waitingItems().some(isLeft)) retryLater();
    else retryPausedLater();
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
    if (result === "done") retryRemaining();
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
      const cancellation = event.data as { owner?: unknown; cancelling?: unknown } | null;
      if (cancellation?.owner === owner && typeof cancellation.cancelling === "string") {
        cancelSeen.add(cancellation.cancelling);
        release(cancellation.cancelling, "cancelled");
        return;
      }
      if (event.data !== owner) return;
      // L'onglet d'origine envoie ; celui-ci prend le relais s'il est fermé.
      void read().then(({ queued }) => {
        if (queued.length > 0) retryLater();
      });
    };
  }

  void read();
  flushAll();

  /** Met en file l'annulation d'une demande qui n'y est plus. */
  const enqueueCancellation = async (item: OutboxItem) => {
    cancelRequested.add(item.id);
    lastOrder = Math.max(Date.now(), lastOrder + 1);
    const entry = toCancellation({ ...item, order: lastOrder, cancelling: false });
    // Visible tout de suite : un second tap n'a plus de bouton.
    content = {
      ...content,
      queued: [...content.queued.filter((x) => x.id !== entry.id), entry],
    };
    emit();
    await putCancellation(entry);
    announceCancellation(entry.id);
    cancelNow(entry);
    notifyTabs();
    await read();
  };

  const cancel = async (id: string) => {
    const known = content.queued.find((x) => x.id === id) ?? delivered.get(id);
    if (!known) return;
    cancelRequested.add(id);
    release(id, "cancelled");
    emit();
    const { before, after } = await updateQueued(known, (x) =>
      // `attempted` est écrit avant tout POST, dans la même base pour tous les onglets.
      !x.cancelling && x.attempted === false ? null : toCancellation(x),
    );
    if (before) announceCancellation(id);
    if (after) {
      cancelNow(after);
      notifyTabs();
      await read();
    } else if (before) {
      await confirmCancelled(before, null); // Jamais partie : rien à dire au serveur.
    } else if (!cancelledIds.has(id)) {
      // Livrée ou retirée entre-temps. Refusée, sa carte d'échec suffit ; sinon, dans le doute,
      // le serveur annule.
      const { failed } = await read();
      if (!failed.some((x) => x.id === id)) await enqueueCancellation(known);
    }
  };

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
    cancel,
    cancelDelivered: async (ticket, item) => {
      const id = requestKey(ticket);
      if (id === null) return;
      const known = content.queued.find((x) => x.id === id && !isClosed(x));
      // Déjà en cours. Une demande de même clé, pas encore retirée, devient l'annulation.
      if (known) return isCancelling(known) ? undefined : cancel(id);
      const { storeId, requestedVariantId, associateName, zoneLabel, createdAt } = ticket;
      await enqueueCancellation({
        id,
        owner,
        order: 0,
        createdAt,
        body: { clientRequestId: id, storeId, requestedVariantId, associateName, zoneLabel },
        item,
      });
    },
    observe: (tickets) => {
      for (const ticket of tickets) {
        const key = requestKey(ticket);
        // `CANCELLED` est définitif : un message tardif ne le remplace pas.
        if (key && arrived.get(key)?.status !== "CANCELLED") arrived.set(key, ticket);
      }
      settleArrived();
    },
    resend: async (id) => {
      const known = content.queued.find((x) => x.id === id);
      if (!known) return;
      const { after } = await updateQueued(known, (x) => ({
        ...x,
        resentAt: new Date().toISOString(),
        serverFailures: 0,
        retryAt: undefined,
        reason: undefined,
        refusal: undefined,
      }));
      if (after?.cancelling) cancelNow(after);
      else fresh.add(id);
      notifyTabs();
      await read();
      if (!after?.cancelling) flush();
    },
    dismiss: (id) => {
      const known = content.queued.find((x) => x.id === id);
      closedKeys.add(id);
      if (known) closedKeys.add(closedKey(known));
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
