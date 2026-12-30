import type { ClientErrorCode } from "@/lib/api";
import type { CreateTicketRequest } from "@/types/api";

/** Dernière cause d'attente : aucune réponse, ou réponse inexploitable du serveur. */
export type WaitReason = "network" | "server";

/** Demande conservée sur l'appareil. Ne contient jamais le jeton de session. */
export interface OutboxItem {
  /** `clientRequestId` du corps. */
  id: string;
  /** Magasin + employé : une demande ne part que sous la session de son auteur. */
  owner: string;
  /** Rang d'envoi, croissant. */
  order: number;
  createdAt: string;
  /** Corps exact, renvoyé tel quel à chaque tentative. */
  body: CreateTicketRequest;
  /** Affichage hors ligne, quand le catalogue est vide. */
  item: { productName: string; size: string; color: string };
  /** Faux tant qu'aucun POST n'a pu partir. Absent (version précédente) : peut-être envoyée. */
  attempted?: boolean;
  /** L'associé a annulé, mais un ticket existe peut-être sur le serveur. */
  cancelling?: boolean;
  /** Départ du délai d'annulation. Absent avec `cancelling` : version précédente. */
  cancelRequestedAt?: string;
  /** Annulation refusée pour une autre raison qu'un ticket déjà pris : l'associé décide. */
  refusal?: ClientErrorCode;
  /** Échecs serveur depuis le dernier « Renvoyer » ; une coupure réseau ne compte pas. */
  serverFailures?: number;
  /** Prochain essai (ms), une fois la demande sortie de l'ordre d'envoi. */
  retryAt?: number;
  reason?: WaitReason;
  /** « Renvoyer » ou « Réessayer » : nouveau départ du délai d'expiration. */
  resentAt?: string;
}

export interface OutboxFailure extends OutboxItem {
  code: ClientErrorCode;
}

export interface OutboxContent {
  queued: OutboxItem[];
  failed: OutboxFailure[];
  /** Faux si IndexedDB n'a pas pu être lu : d'autres demandes peuvent s'y trouver. */
  complete: boolean;
}

type StoreName = "queue" | "failed";

const DB_NAME = "store-runner-outbox";
const STORES: StoreName[] = ["queue", "failed"];
const FALLBACK_PREFIX = "store-runner:outbox:";
/** iOS laisse parfois IndexedDB sans réponse : au-delà, on passe au repli. */
const DB_TIMEOUT_MS = 2_000;

/* ---------- IndexedDB ---------- */

let connection: Promise<IDBDatabase> | null = null;

function getFactory(): IDBFactory | null {
  try {
    return typeof indexedDB === "undefined" ? null : indexedDB;
  } catch {
    return null;
  }
}

function disconnect(): void {
  void connection?.then(
    (db) => db.close(),
    () => undefined,
  );
  connection = null;
}

function connect(factory: IDBFactory): Promise<IDBDatabase> {
  if (connection) return connection;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        request.result.createObjectStore(name, { keyPath: "id" }).createIndex("owner", "owner");
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const forget = () => {
        if (connection === opening) connection = null;
      };
      db.onclose = forget;
      db.onversionchange = () => {
        db.close();
        forget();
      };
      resolve(db);
    };
  });
  connection = opening;
  return opening;
}

/** Résout une fois la transaction validée. Une connexion fermée est rouverte une fois. */
function transact<T>(
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => () => T,
): Promise<T> {
  const factory = getFactory();
  if (!factory) return Promise.reject(new Error("IndexedDB unavailable"));

  let timedOut = false;
  let current: IDBTransaction | null = null;
  const attempt = async (): Promise<T> => {
    const db = await connect(factory);
    if (timedOut) throw new Error("IndexedDB timeout");
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORES, mode, { durability: "strict" });
      current = tx;
      const result = work(tx);
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  };

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        current?.abort();
      } catch {
        // Transaction déjà terminée.
      }
      disconnect();
      reject(new Error("IndexedDB timeout"));
    }, DB_TIMEOUT_MS);
    attempt()
      .catch((error: unknown) => {
        if (timedOut) throw error;
        disconnect();
        return attempt();
      })
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

/* ---------- Repli : localStorage, puis mémoire ---------- */

const memory = {
  queue: new Map<string, OutboxItem>(),
  failed: new Map<string, OutboxFailure>(),
};

const fallbackKey = (store: StoreName, id: string) => `${FALLBACK_PREFIX}${store}:${id}`;

function parseItem(raw: string | null): OutboxItem | null {
  try {
    const data = JSON.parse(raw ?? "null") as Partial<OutboxItem> | null;
    return typeof data?.id === "string" && data.body && data.item ? (data as OutboxItem) : null;
  } catch {
    return null;
  }
}

function readFallback(store: StoreName): OutboxItem[] {
  const items: OutboxItem[] = [];
  try {
    const { localStorage } = window;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(fallbackKey(store, ""))) continue;
      const item = parseItem(localStorage.getItem(key));
      if (item) items.push(item);
    }
  } catch {
    // Stockage bloqué : il reste la mémoire.
  }
  // En dernier : une copie en mémoire suit un refus d'écriture, elle est plus récente.
  return [...items, ...memory[store].values()];
}

/** Une clé par demande : deux onglets ne s'écrasent pas. Vrai si l'écriture survit à l'onglet. */
function writeFallback(store: "queue", item: OutboxItem): boolean;
function writeFallback(store: "failed", item: OutboxFailure): boolean;
function writeFallback(store: StoreName, item: OutboxItem | OutboxFailure): boolean {
  try {
    window.localStorage.setItem(fallbackKey(store, item.id), JSON.stringify(item));
    memory[store].delete(item.id);
    return true;
  } catch {
    (memory[store] as Map<string, OutboxItem>).set(item.id, item);
    return false;
  }
}

function removeFallback(store: StoreName, id: string): void {
  memory[store].delete(id);
  try {
    window.localStorage.removeItem(fallbackKey(store, id));
  } catch {
    // Rien n'a pu y être écrit.
  }
}

/* ---------- Opérations ---------- */

/** N'échoue jamais. Faux si la demande n'est gardée qu'en mémoire. */
export async function putQueued(item: OutboxItem): Promise<boolean> {
  try {
    await transact("readwrite", (tx) => {
      tx.objectStore("queue").put(item);
      return () => undefined;
    });
    return true;
  } catch {
    return writeFallback("queue", item);
  }
}

/**
 * Met une annulation en file, à la place de la demande ou de l'échec de même clé.
 * N'échoue jamais.
 */
export async function putCancellation(item: OutboxItem): Promise<void> {
  try {
    await transact("readwrite", (tx) => {
      tx.objectStore("queue").put(item);
      tx.objectStore("failed").delete(item.id);
      return () => undefined;
    });
    removeFallback("queue", item.id);
  } catch {
    writeFallback("queue", item);
  }
  removeFallback("failed", item.id);
}

/**
 * Une copie de repli suit un refus d'IndexedDB : elle est plus récente que la ligne.
 * Un drapeau levé d'un côté ou de l'autre reste levé.
 */
function combine(row: OutboxItem, copy: OutboxItem | undefined): OutboxItem {
  if (!copy) return row;
  return {
    ...row,
    ...copy,
    attempted: row.attempted !== false || copy.attempted !== false,
    cancelling: row.cancelling === true || copy.cancelling === true,
    cancelRequestedAt: copy.cancelRequestedAt ?? row.cancelRequestedAt,
  };
}

export interface OutboxUpdate {
  /** `null` : la demande n'était plus dans la file. */
  before: OutboxItem | null;
  after: OutboxItem | null;
}

/**
 * Lit, modifie et réécrit une demande dans une seule transaction ; `change` rend `null` pour
 * la supprimer. Une demande déjà supprimée n'est jamais recréée. N'échoue jamais : si
 * IndexedDB ne répond pas, `known` est copiée dans le repli et compte comme déjà envoyée.
 */
export async function updateQueued(
  known: OutboxItem,
  change: (item: OutboxItem) => OutboxItem | null,
): Promise<OutboxUpdate> {
  const { id } = known;
  const findCopy = () => readFallback("queue").findLast((x) => x.id === id);
  let inDatabase: OutboxUpdate = { before: null, after: null };
  let unreadable = false;
  try {
    inDatabase = await transact("readwrite", (tx) => {
      const store = tx.objectStore("queue");
      const row = store.get(id) as IDBRequest<OutboxItem | undefined>;
      let update: OutboxUpdate = { before: null, after: null };
      row.onsuccess = () => {
        if (!row.result) return;
        const before = combine(row.result, findCopy());
        const after = change(before);
        update = { before, after };
        if (after === null) store.delete(id);
        else if (after !== row.result) store.put(after);
      };
      return () => update;
    });
  } catch {
    unreadable = getFactory() !== null;
  }
  if (inDatabase.before) {
    removeFallback("queue", id);
    return inDatabase;
  }
  const before = findCopy() ?? (unreadable ? { ...known, attempted: true } : null);
  if (!before) return { before: null, after: null };
  const after = change(before);
  if (after === null) removeFallback("queue", id);
  else writeFallback("queue", after);
  return { before, after };
}

export function isMemoryOnly(id: string): boolean {
  return memory.queue.has(id);
}

/** Demandes d'un employé, de la plus ancienne à la plus récente. */
export async function readOutbox(owner: string): Promise<OutboxContent> {
  let stored: [OutboxItem[], OutboxFailure[]] = [[], []];
  let complete = true;
  try {
    stored = await transact("readonly", (tx) => {
      const queue = tx.objectStore("queue").index("owner").getAll(owner);
      const failed = tx.objectStore("failed").index("owner").getAll(owner);
      return () => [queue.result as OutboxItem[], failed.result as OutboxFailure[]];
    });
  } catch {
    complete = getFactory() === null;
  }
  const merge = <T extends OutboxItem>(fallback: T[], items: T[]): T[] =>
    [...new Map([...fallback, ...items].map((x) => [x.id, x])).values()]
      .filter((x) => x.owner === owner)
      .sort((a, b) => a.order - b.order);
  const copies = readFallback("queue");
  const rows = stored[0].map((row) => combine(row, copies.findLast((x) => x.id === row.id)));
  return {
    queued: merge(copies, rows),
    failed: merge(readFallback("failed") as OutboxFailure[], stored[1]),
    complete,
  };
}

/**
 * Passe une demande de la file aux échecs, en une seule transaction si possible. Faux, sans
 * rien changer, si elle a été annulée ou retirée entre-temps, même depuis un autre onglet.
 */
export async function moveToFailed(item: OutboxItem, code: ClientErrorCode): Promise<boolean> {
  const failure: OutboxFailure = { ...item, code };
  const copy = readFallback("queue").findLast((x) => x.id === item.id);
  if (copy?.cancelling) return false;
  let moved = true;
  try {
    moved = await transact("readwrite", (tx) => {
      const queue = tx.objectStore("queue");
      const row = queue.get(item.id) as IDBRequest<OutboxItem | undefined>;
      const canMove = () => (row.result ?? copy) !== undefined && !row.result?.cancelling;
      row.onsuccess = () => {
        if (!canMove()) return;
        tx.objectStore("failed").put(failure);
        queue.delete(item.id);
      };
      return canMove;
    });
  } catch {
    writeFallback("failed", failure);
  }
  if (moved) removeFallback("queue", item.id);
  return moved;
}

/** Demande livrée, ou échec lu par l'associé. */
export async function removeFromOutbox(id: string): Promise<void> {
  for (const store of STORES) removeFallback(store, id);
  try {
    await transact("readwrite", (tx) => {
      for (const store of STORES) tx.objectStore(store).delete(id);
      return () => undefined;
    });
  } catch {
    // Au pire, la demande est renvoyée : le serveur rend le même ticket.
  }
}

/** Des demandes attendent sur cet appareil, tous employés confondus. */
export async function hasUnsentRequests(): Promise<boolean> {
  if (readFallback("queue").length > 0) return true;
  try {
    return await transact("readonly", (tx) => {
      const count = tx.objectStore("queue").count();
      return () => count.result > 0;
    });
  } catch {
    return false;
  }
}
