import type { ClientErrorCode } from "@/lib/api";
import type { CreateTicketRequest } from "@/types/api";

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
  const items: OutboxItem[] = [...memory[store].values()];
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
  return items;
}

/** Une clé par demande : deux onglets ne s'écrasent pas. Vrai si l'écriture survit à l'onglet. */
function writeFallback(store: "queue", item: OutboxItem): boolean;
function writeFallback(store: "failed", item: OutboxFailure): boolean;
function writeFallback(store: StoreName, item: OutboxItem | OutboxFailure): boolean {
  try {
    window.localStorage.setItem(fallbackKey(store, item.id), JSON.stringify(item));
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
  return {
    queued: merge(readFallback("queue"), stored[0]),
    failed: merge(readFallback("failed") as OutboxFailure[], stored[1]),
    complete,
  };
}

/** Passe une demande de la file aux échecs, en une seule transaction si possible. */
export async function moveToFailed(item: OutboxItem, code: ClientErrorCode): Promise<void> {
  const failure: OutboxFailure = { ...item, code };
  try {
    await transact("readwrite", (tx) => {
      tx.objectStore("failed").put(failure);
      tx.objectStore("queue").delete(item.id);
      return () => undefined;
    });
  } catch {
    writeFallback("failed", failure);
  }
  removeFallback("queue", item.id);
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
