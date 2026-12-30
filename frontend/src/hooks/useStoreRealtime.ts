"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getProducts, getTickets } from "@/lib/api";
import { WS_URL } from "@/lib/config";
import {
  applyInventoryToTickets,
  applyInventoryUpdate,
  isTicketTerminal,
  replaceTickets,
  upsertProduct,
  upsertTicket,
  type LiveTicket,
} from "@/lib/domain";
import { connectRealtime, type ConnectionStatus } from "@/lib/ws";
import type { Product, Ticket, Variant } from "@/types/api";

export type TicketEventKind = "created" | "updated";
export type TicketListener = (kind: TicketEventKind, ticket: Ticket) => void;

export interface StoreRealtime {
  tickets: LiveTicket[];
  products: Product[];
  connection: ConnectionStatus;
  /** Vrai jusqu'à la fin du premier chargement REST. */
  loading: boolean;
  syncing: boolean;
  syncFailed: boolean;
  /** Nombre de relectures REST auxquelles le serveur a répondu : preuve que le réseau marche. */
  syncCount: number;
  /** Début (`performance.now()`) de la dernière de ces relectures. */
  syncedSince: number;
  resync: () => Promise<void>;
  /** Applique une réponse REST sans attendre l'événement WebSocket. */
  applyTicket: (ticket: Ticket) => void;
  applyVariant: (variant: Variant) => void;
  /** Ajoute ou actualise un produit obtenu hors catalogue chargé (scan). */
  applyProduct: (product: Product) => void;
  /** Événements temps réel (hors réponses REST locales). Retourne le désabonnement. */
  onTicketEvent: (listener: TicketListener) => () => void;
}

/**
 * Données temps réel du magasin de la session. `session` à `null` : aucun appel, aucun
 * socket. Un changement de magasin ou de jeton repart d'un état vide.
 */
export function useStoreRealtime(
  session: { storeId: number; token: string } | null,
): StoreRealtime {
  const storeId = session?.storeId ?? null;
  const token = session?.token ?? null;
  const [tickets, setTickets] = useState<LiveTicket[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [connection, setConnection] = useState<ConnectionStatus>("connecting");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const [syncCount, setSyncCount] = useState(0);
  const [syncedSince, setSyncedSince] = useState(0);

  const listeners = useRef(new Set<TicketListener>());
  /** Un statut terminal est définitif : un message tardif ne doit pas rouvrir le ticket. */
  const closedIds = useRef(new Set<number>());
  /** Tickets déjà signalés comme nouveaux (ou présents au premier chargement). */
  const announcedIds = useRef<Set<number> | null>(null);
  const syncId = useRef(0);
  /** Changements reçus pendant un GET : rejoués sur l'instantané, qui peut les précéder. */
  const journal = useRef<{ tickets: Ticket[]; variants: Variant[] } | null>(null);
  /** Produits ajoutés par scan : conservés même si `GET /products` ne les liste pas. */
  const scannedIds = useRef(new Set<number>());
  const latestTickets = useRef<LiveTicket[]>([]);
  /** Magasin affiché : écarte les réponses REST arrivées après un changement d'employé. */
  const currentStoreId = useRef<number | null>(null);

  useEffect(() => {
    latestTickets.current = tickets;
  }, [tickets]);

  const applyTicket = useCallback((ticket: Ticket) => {
    if (ticket.storeId !== currentStoreId.current) return;
    if (isTicketTerminal(ticket.status)) closedIds.current.add(ticket.id);
    else if (closedIds.current.has(ticket.id)) return;
    journal.current?.tickets.push(ticket);
    setTickets((prev) => upsertTicket(prev, ticket));
  }, []);

  const applyVariant = useCallback((variant: Variant) => {
    journal.current?.variants.push(variant);
    setProducts((prev) => applyInventoryUpdate(prev, variant));
    setTickets((prev) => applyInventoryToTickets(prev, variant));
  }, []);

  const applyProduct = useCallback((product: Product) => {
    if (product.storeId !== currentStoreId.current) return;
    scannedIds.current.add(product.id);
    journal.current?.variants.push(...product.variants);
    setProducts((prev) => upsertProduct(prev, product));
  }, []);

  const emit = useCallback((kind: TicketEventKind, ticket: Ticket) => {
    listeners.current.forEach((listener) => listener(kind, ticket));
  }, []);

  /**
   * Une demande passée en rupture pendant une coupure disparaît de la file ACTIVE
   * sans événement : on relit les ruptures pour prévenir l'associé qui attend.
   */
  const reportMissedOutOfStock = useCallback(
    async (storeId: number, vanished: ReadonlySet<number>) => {
      try {
        const { items } = await getTickets(storeId, "OUT_OF_STOCK");
        if (storeId !== currentStoreId.current) return;
        for (const ticket of items) {
          if (!vanished.has(ticket.id) || closedIds.current.has(ticket.id)) continue;
          closedIds.current.add(ticket.id);
          emit("updated", ticket);
        }
      } catch {
        // Information complémentaire : la file principale est déjà à jour.
      }
    },
    [emit],
  );

  const resync = useCallback(async () => {
    if (storeId === null || storeId !== currentStoreId.current) return;
    const id = ++syncId.current;
    const startedAt = performance.now();
    const pending: { tickets: Ticket[]; variants: Variant[] } = { tickets: [], variants: [] };
    journal.current = pending;
    setSyncing(true);
    const [ticketsResult, productsResult] = await Promise.allSettled([
      getTickets(storeId, "ACTIVE"),
      getProducts(storeId),
    ]);
    if (id !== syncId.current) return;

    journal.current = null;
    if (ticketsResult.status === "fulfilled") {
      const snapshot = ticketsResult.value.items.filter((t) => !closedIds.current.has(t.id));
      const present = new Set([...snapshot, ...pending.tickets].map((t) => t.id));
      const vanished = new Set(
        latestTickets.current
          .map((t) => t.id)
          .filter((ticketId) => !present.has(ticketId) && !closedIds.current.has(ticketId)),
      );
      if (vanished.size > 0) void reportMissedOutOfStock(storeId, vanished);

      setTickets((prev) => {
        const merged = pending.tickets.reduce<LiveTicket[]>(
          (list, ticket) => upsertTicket(list, ticket),
          replaceTickets(prev, snapshot),
        );
        return pending.variants.reduce(applyInventoryToTickets, merged);
      });

      // Demandes arrivées pendant une coupure : elles méritent la même alerte.
      const announced = announcedIds.current;
      if (announced === null) {
        announcedIds.current = new Set(snapshot.map((t) => t.id));
      } else {
        for (const ticket of snapshot) {
          if (announced.has(ticket.id)) continue;
          announced.add(ticket.id);
          if (ticket.status === "PENDING") emit("created", ticket);
        }
      }
    }
    if (productsResult.status === "fulfilled") {
      const { items } = productsResult.value;
      const listed = new Set(items.map((p) => p.id));
      setProducts((prev) =>
        pending.variants.reduce(applyInventoryUpdate, [
          ...items,
          ...prev.filter((p) => scannedIds.current.has(p.id) && !listed.has(p.id)),
        ]),
      );
    }
    setSyncFailed(
      ticketsResult.status === "rejected" || productsResult.status === "rejected",
    );
    if (ticketsResult.status === "fulfilled" || productsResult.status === "fulfilled") {
      setSyncCount((count) => count + 1);
      setSyncedSince(startedAt);
    }
    setSyncing(false);
    setLoading(false);
  }, [emit, reportMissedOutOfStock, storeId]);

  useEffect(() => {
    if (storeId === null || token === null) return;
    currentStoreId.current = storeId;
    void resync();
    const connection = connectRealtime({
      url: WS_URL,
      storeId,
      token,
      onStatus: setConnection,
      // Recharge aussi à la première connexion : couvre l'intervalle entre le
      // GET initial et l'abonnement.
      onConnected: () => void resync(),
      // Le socket ne dit pas pourquoi : si le jeton a expiré, le REST répondra 401.
      onRejected: () => void resync(),
      onTicket: (type, ticket) => {
        applyTicket(ticket);
        if (type === "TICKET_UPDATED") {
          emit("updated", ticket);
          return;
        }
        const announced = announcedIds.current;
        if (announced?.has(ticket.id)) return;
        announced?.add(ticket.id);
        emit("created", ticket);
      },
      onInventory: applyVariant,
    });

    // Au réveil d'un téléphone, le socket peut sembler ouvert avec des données périmées.
    const onVisible = () => {
      if (document.visibilityState === "visible") void resync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      connection.close();
      currentStoreId.current = null;
      syncId.current += 1;
      closedIds.current = new Set();
      announcedIds.current = null;
      journal.current = null;
      scannedIds.current = new Set();
      latestTickets.current = [];
      setTickets([]);
      setProducts([]);
      setConnection("connecting");
      setLoading(true);
      setSyncing(false);
      setSyncFailed(false);
    };
  }, [applyTicket, applyVariant, emit, resync, storeId, token]);

  const onTicketEvent = useCallback((listener: TicketListener) => {
    const set = listeners.current;
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }, []);

  return useMemo(
    () => ({
      tickets,
      products,
      connection,
      loading,
      syncing,
      syncFailed,
      syncCount,
      syncedSince,
      resync,
      applyTicket,
      applyVariant,
      applyProduct,
      onTicketEvent,
    }),
    [
      tickets,
      products,
      connection,
      loading,
      syncing,
      syncFailed,
      syncCount,
      syncedSince,
      resync,
      applyTicket,
      applyVariant,
      applyProduct,
      onTicketEvent,
    ],
  );
}
