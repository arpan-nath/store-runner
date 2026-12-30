import type {
  ActiveTicketStatus,
  PatchStockRequest,
  Product,
  TerminalTicketStatus,
  Ticket,
  TicketStatus,
  Variant,
  VariantWithProduct,
} from "@/types/api";
import type { Locale } from "@/lib/i18n";

/**
 * Ticket côté client. `alternativeOutcome` retient la réponse de l'associé :
 * l'API conserve `alternativeVariantId` après un refus, donc un ticket `FOUND`
 * ne dit pas à lui seul quel article (demandé ou alternatif) a été trouvé.
 */
export interface LiveTicket extends Ticket {
  alternativeOutcome?: "accepted" | "declined";
}

/* ---------- Garde-fou stock ---------- */

export function isVariantRequestable(
  variant: Pick<Variant, "stockQuantity" | "isAvailable">,
): boolean {
  return variant.stockQuantity > 0 && variant.isAvailable === true;
}

/**
 * Corps du PATCH pour une nouvelle quantité. Sans `isAvailable`, l'API remet la
 * variante disponible dès que le stock est > 0 : on préserve donc explicitement
 * une indisponibilité posée à la main.
 */
export function stockPatchFor(variant: Variant, nextQuantity: number): PatchStockRequest {
  const stockQuantity = Math.max(0, Math.trunc(nextQuantity));
  if (stockQuantity > 0 && variant.stockQuantity > 0 && !variant.isAvailable) {
    return { stockQuantity, isAvailable: false };
  }
  return { stockQuantity };
}

/* ---------- Statuts ---------- */

const TERMINAL: readonly TicketStatus[] = ["OUT_OF_STOCK", "COMPLETED", "CANCELLED"];

export function isTicketTerminal(status: TicketStatus): status is TerminalTicketStatus {
  return TERMINAL.includes(status);
}

export function isTicketActive(status: TicketStatus): status is ActiveTicketStatus {
  return !isTicketTerminal(status);
}

/** Statuts depuis lesquels le runner peut proposer une alternative (§3.1). */
export function canProposeAlternative(status: TicketStatus): boolean {
  return status === "PENDING" || status === "ALTERNATIVE_DECLINED";
}

const CLAIMED: readonly TicketStatus[] = [
  "FOUND",
  "ALTERNATIVE_PROPOSED",
  "ALTERNATIVE_ACCEPTED",
  "ALTERNATIVE_DECLINED",
  "OUT_OF_STOCK",
  "COMPLETED",
];

/**
 * Statut cité par le message d'un `409 TICKET_ALREADY_CLAIMED` : l'API ne le donne que là.
 * `null` si le texte change ou cite un statut inconnu.
 */
export function claimedStatusIn(message: string): TicketStatus | null {
  const words: string[] = message.match(/[A-Z_]+/g) ?? [];
  return CLAIMED.find((status) => words.includes(status)) ?? null;
}

/** Clé de la demande d'origine, comparable à celle de la file d'envoi. */
export function requestKey(ticket: Ticket): string | null {
  return ticket.clientRequestId?.toLowerCase() ?? null;
}

/* ---------- Formatage ---------- */

export function formatTicketNumber(n: number): string {
  return `#${String(n).padStart(3, "0")}`;
}

function elapsedMs(createdAt: string, nowMs: number): number {
  const ms = nowMs - Date.parse(createdAt);
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

export function formatElapsed(createdAt: string, nowMs: number, locale: Locale): string {
  const total = Math.floor(elapsedMs(createdAt, nowMs) / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  if (days > 0) return `${days}${locale === "fr" ? "j" : "d"} ${pad(hours)}h`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  if (minutes > 0) return `${minutes}m ${pad(seconds)}s`;
  return `${seconds}s`;
}

/** Durée moyenne de réponse : `48s`, `1m 12s`, ou `—` sans donnée. */
export function formatResponseDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

/** Le backend renvoie un ratio strict dans [0, 1] (`outOfStockCount / totalTickets`). */
export function formatOutOfStockRate(rate: number, totalTickets: number): string {
  if (totalTickets === 0 || !Number.isFinite(rate)) return "0%";
  const ratio = Math.min(1, Math.max(0, rate));
  const pct = Math.round(ratio * 100 * 10) / 10;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

/** Jour calendaire `AAAA-MM-JJ` du magasin, sans décalage de fuseau. */
export function formatDay(date: string, locale: Locale): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return date;
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(day);
}

export type ElapsedLevel = "ok" | "warning" | "late";

/** Ambre dès 3 min, rouge dès 5 min. */
export function elapsedLevel(createdAt: string, nowMs: number): ElapsedLevel {
  const ms = elapsedMs(createdAt, nowMs);
  if (ms >= 5 * 60_000) return "late";
  if (ms >= 3 * 60_000) return "warning";
  return "ok";
}

/* ---------- Tickets ---------- */

function isOlder(a: string, b: string): boolean {
  return Date.parse(a) < Date.parse(b);
}

function byOldest(a: Ticket, b: Ticket): number {
  return Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id;
}

function nextOutcome(
  existing: LiveTicket | undefined,
  incoming: Ticket,
): LiveTicket["alternativeOutcome"] {
  if (incoming.status === "ALTERNATIVE_ACCEPTED") return "accepted";
  if (incoming.status === "ALTERNATIVE_DECLINED") return "declined";
  if (incoming.status === "FOUND") return existing?.alternativeOutcome;
  return undefined;
}

function mergeTicket(existing: LiveTicket | undefined, incoming: Ticket): LiveTicket {
  const merged: LiveTicket = {
    ...incoming,
    requestedVariant: incoming.requestedVariant ?? existing?.requestedVariant,
    alternativeVariant:
      incoming.alternativeVariant ??
      (existing?.alternativeVariantId === incoming.alternativeVariantId
        ? existing.alternativeVariant
        : null),
  };
  const outcome = nextOutcome(existing, incoming);
  if (outcome) merged.alternativeOutcome = outcome;
  return merged;
}

/**
 * Upsert par `id`, trié du plus ancien au plus récent. Un message plus ancien que
 * l'état local (réponse REST doublée par un événement WebSocket) est ignoré.
 */
export function upsertTicket(
  tickets: readonly LiveTicket[],
  incoming: Ticket,
  { activeOnly = true }: { activeOnly?: boolean } = {},
): LiveTicket[] {
  const existing = tickets.find((t) => t.id === incoming.id);
  if (existing && isOlder(incoming.updatedAt, existing.updatedAt)) return [...tickets];

  const others = tickets.filter((t) => t.id !== incoming.id);
  if (activeOnly && isTicketTerminal(incoming.status)) return others;
  return [...others, mergeTicket(existing, incoming)].sort(byOldest);
}

/** Remplace la file par un instantané REST, en gardant la réponse connue à l'alternative. */
export function replaceTickets(
  previous: readonly LiveTicket[],
  snapshot: readonly Ticket[],
): LiveTicket[] {
  return snapshot
    .filter((t) => isTicketActive(t.status))
    .map((ticket) => {
      const existing = previous.find((t) => t.id === ticket.id);
      // Refus suivi d'un FOUND appris par resynchronisation : une nouvelle
      // proposition a pu être acceptée entre-temps, l'issue n'est plus certaine.
      const uncertain =
        ticket.status === "FOUND" && existing?.status === "ALTERNATIVE_DECLINED";
      return mergeTicket(
        uncertain ? { ...existing, alternativeOutcome: undefined } : existing,
        ticket,
      );
    })
    .sort(byOldest);
}

export type HandoverTarget = "requested" | "alternative" | "unknown";

/** Article que le runner doit prendre / remettre pour ce ticket. */
export function handoverTarget(ticket: LiveTicket): HandoverTarget {
  if (ticket.status === "ALTERNATIVE_ACCEPTED") return "alternative";
  if (ticket.status !== "FOUND" || ticket.alternativeVariantId === null) return "requested";
  if (ticket.alternativeOutcome === "accepted") return "alternative";
  if (ticket.alternativeOutcome === "declined") return "requested";
  return "unknown";
}

/** Vue d'affichage d'une variante du ticket, avec repli sur le catalogue si l'API l'omet. */
export function resolveTicketVariant(
  ticket: Ticket,
  which: "requested" | "alternative",
  products: readonly Product[],
): VariantWithProduct | null {
  const embedded = which === "requested" ? ticket.requestedVariant : ticket.alternativeVariant;
  if (embedded) return embedded;
  const id = which === "requested" ? ticket.requestedVariantId : ticket.alternativeVariantId;
  for (const product of products) {
    const variant = product.variants.find((v) => v.id === id);
    if (variant) return { ...variant, product };
  }
  return null;
}

/* ---------- Inventaire ---------- */

export function applyInventoryUpdate(
  products: readonly Product[],
  updated: Variant,
): Product[] {
  return products.map((product) => {
    const current = product.variants.find((v) => v.id === updated.id);
    if (!current || isOlder(updated.updatedAt, current.updatedAt)) return product;
    return {
      ...product,
      variants: product.variants.map((v) => (v.id === updated.id ? { ...v, ...updated } : v)),
    };
  });
}

/**
 * Insère ou actualise un produit (résultat de scan). Une variante connue plus
 * récente que la réponse (événement WebSocket) est conservée.
 */
export function upsertProduct(products: readonly Product[], incoming: Product): Product[] {
  const existing = products.find((p) => p.id === incoming.id);
  if (!existing) return [...products, incoming];
  const variants = incoming.variants.map((variant) => {
    const current = existing.variants.find((v) => v.id === variant.id);
    return current && isOlder(variant.updatedAt, current.updatedAt) ? current : variant;
  });
  return products.map((p) => (p.id === incoming.id ? { ...incoming, variants } : p));
}

function refreshVariant<T extends VariantWithProduct | null | undefined>(
  variant: T,
  updated: Variant,
): T {
  if (!variant || variant.id !== updated.id || isOlder(updated.updatedAt, variant.updatedAt)) {
    return variant;
  }
  return { ...variant, ...updated, product: variant.product };
}

/** Répercute le stock sur les vues dénormalisées des tickets (sans toucher à leur statut). */
export function applyInventoryToTickets(
  tickets: readonly LiveTicket[],
  updated: Variant,
): LiveTicket[] {
  return tickets.map((t) =>
    t.requestedVariantId === updated.id || t.alternativeVariantId === updated.id
      ? {
          ...t,
          requestedVariant: refreshVariant(t.requestedVariant, updated),
          alternativeVariant: refreshVariant(t.alternativeVariant, updated),
        }
      : t,
  );
}

/** Alternatives encore demandables, en tenant compte du stock temps réel. */
export function liveAlternatives(
  items: readonly Variant[],
  products: readonly Product[],
): Variant[] {
  const live = new Map(products.flatMap((p) => p.variants.map((v) => [v.id, v] as const)));
  return items
    .map((item) => {
      const current = live.get(item.id);
      return current && !isOlder(current.updatedAt, item.updatedAt) ? current : item;
    })
    .filter(isVariantRequestable);
}

/* ---------- Catalogue ---------- */

function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

/** Filtre insensible à la casse et aux accents ; chaque mot de la requête doit correspondre. */
export function filterProducts(
  products: readonly Product[],
  query: string,
  category: string | null,
): Product[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return products.filter((p) => {
    if (category && p.category !== category) return false;
    if (words.length === 0) return true;
    const haystack = normalize(
      [p.name, p.sku, p.brand, p.category, ...p.variants.map((v) => v.variantSku)].join(" "),
    );
    return words.every((word) => haystack.includes(word));
  });
}

export function listCategories(products: readonly Product[]): string[] {
  return [...new Set(products.map((p) => p.category))].sort((a, b) => a.localeCompare(b));
}

const LETTER_SIZES = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"];

/** Tailles en ordre naturel (7.5 < 8 < 10, S < M < L), puis couleur. */
export function sortVariants(variants: readonly Variant[]): Variant[] {
  const letterRank = (size: string) => LETTER_SIZES.indexOf(size.toUpperCase());
  return [...variants].sort((a, b) => {
    const byNumber = Number(a.size) - Number(b.size);
    const [rankA, rankB] = [letterRank(a.size), letterRank(b.size)];
    const bySize = Number.isFinite(byNumber)
      ? byNumber
      : rankA >= 0 && rankB >= 0
        ? rankA - rankB
        : a.size.localeCompare(b.size, undefined, { numeric: true });
    return bySize || a.color.localeCompare(b.color);
  });
}
