import { ApiClientError, createTicket } from "@/lib/api";
import {
  isMemoryOnly,
  moveToFailed,
  putQueued,
  readOutbox,
  removeFromOutbox,
  type OutboxContent,
  type OutboxFailure,
  type OutboxItem,
} from "@/lib/outboxStore";
import { loadSession } from "@/lib/session";
import { randomUuid } from "@/lib/uuid";
import type { CreateTicketRequest, StaffProfile, Ticket } from "@/types/api";

export const RETRY_BASE_MS = 1_000;
export const RETRY_CAP_MS = 30_000;
const LOCK_WAIT_MS = 15_000;
const CHANNEL = "store-runner:outbox";

/**
 * `queued` : gardée, renvoi automatique. `memory` : idem, mais perdue si l'app est fermée.
 * `stopped` : gardée, la session s'est fermée ou a changé entre-temps.
 */
export type SendOutcome = "sent" | "queued" | "memory" | "failed" | "stopped";

export interface QueuedRequest extends OutboxItem {
  /** `sending` tant que le premier essai n'a pas échoué. */
  phase: "sending" | "waiting";
  memoryOnly: boolean;
}

export interface OutboxView {
  queued: QueuedRequest[];
  failed: OutboxFailure[];
}

export interface OutboxOptions {
  owner: string;
  onChange: (view: OutboxView) => void;
  onDelivered: (ticket: Ticket) => void;
  onFailed: (error: ApiClientError) => void;
  /** Fin d'une passe où au moins une demande a été livrée ou refusée. */
  onSettled: (result: { failed: boolean }) => void;
}

export interface Outbox {
  send: (
    request: Omit<CreateTicketRequest, "clientRequestId">,
    item: OutboxItem["item"],
  ) => Promise<SendOutcome>;
  flush: () => void;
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
    ![401, 408, 429].includes(error.status)
  );
}

function isTicket(value: unknown): value is Ticket {
  if (typeof value !== "object" || value === null) return false;
  const { id, storeId, ticketNumber, status, createdAt, updatedAt } = value as Partial<Ticket>;
  return (
    [id, storeId, ticketNumber].every((x) => typeof x === "number") &&
    [status, createdAt, updatedAt].every((x) => typeof x === "string")
  );
}

/** Demandes livrées ou masquées : ignorées même si leur suppression a échoué. */
const closedIds = new Set<string>();
let lastOrder = 0;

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

type PassResult = "done" | "retry" | "halted";

export function startOutbox({
  owner,
  onChange,
  onDelivered,
  onFailed,
  onSettled,
}: OutboxOptions): Outbox {
  let stopped = false;
  let running = false;
  let again = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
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
    const view: OutboxView = {
      queued: content.queued.filter(isOpen).map((x) => ({
        ...x,
        phase: fresh.has(x.id) ? "sending" : "waiting",
        memoryOnly: isMemoryOnly(x.id),
      })),
      failed: content.failed.filter(isOpen),
    };
    const size = view.queued.length + view.failed.length;
    if (size > 0 || shown > 0) onChange(view);
    shown = size;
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

  /** Vide la file dans l'ordre, jusqu'au premier échec passager. */
  const pass = async (): Promise<PassResult> => {
    let settled = false;
    let refused = false;
    try {
      while (!stopped) {
        const tracked = [...waiters].filter(([, w]) => w.stored).map(([id]) => id);
        const { queued, failed, complete } = await read();
        if (stopped) break;
        const next = queued[0];
        if (!next) {
          if (!complete) return "retry";
          // Déjà traitées par un autre onglet.
          for (const id of tracked) {
            release(id, failed.some((x) => x.id === id) ? "failed" : "sent");
          }
          attempts = 0;
          return "done";
        }

        // Synchrone avec la lecture du jeton dans `api.ts` : rien ne s'intercale.
        if (!ownsSession(owner)) {
          releaseAll("stopped");
          emit();
          return "halted";
        }
        let ticket: Ticket;
        try {
          ticket = await createTicket(next.body);
          if (!isTicket(ticket)) throw new Error("Malformed ticket");
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 401) {
            releaseAll("stopped");
            emit();
            return "halted";
          }
          if (!isDefinitive(error)) {
            releaseAll("queued");
            emit();
            return "retry";
          }
          await moveToFailed(next, error.code);
          await read();
          settled = refused = true;
          attempts = 0;
          release(next.id, "failed");
          if (ownsSession(owner)) onFailed(error);
          notifyTabs();
          continue;
        }
        closedIds.add(next.id);
        settled = true;
        attempts = 0;
        emit();
        if (ownsSession(owner)) onDelivered(ticket);
        release(next.id, "sent");
        await removeFromOutbox(next.id);
        notifyTabs();
      }
      return "halted";
    } finally {
      if (settled && ownsSession(owner)) onSettled({ failed: refused });
    }
  };

  const retryLater = () => {
    if (stopped || running || timer !== undefined) return;
    const delay = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.min(attempts, 10));
    attempts += 1;
    timer = setTimeout(flush, delay * (0.5 + Math.random() / 2));
  };

  const run = async () => {
    let result: PassResult;
    do {
      again = false;
      result = await exclusive(owner, pass).catch(() => "retry" as const);
    } while (again && !stopped && result !== "halted");
    running = false;
    if (result === "retry") retryLater();
  };

  function flush(): void {
    if (stopped) return;
    clearTimeout(timer);
    timer = undefined;
    // Un déclencheur reçu pendant une passe en relance une autre.
    again = true;
    if (running) return;
    running = true;
    void run();
  }

  const onOnline = () => {
    attempts = 0;
    flush();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") flush();
  };
  window.addEventListener("online", onOnline);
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
  flush();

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
    flush,
    dismiss: (id) => {
      closedIds.add(id);
      emit();
      void removeFromOutbox(id).then(notifyTabs);
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      channel?.close();
      releaseAll("stopped");
    },
  };
}
