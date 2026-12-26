/** Types 1:1 avec `docs/api-contract.md`. Horodatages : ISO-8601 UTC. */

export interface Variant {
  id: number;
  productId: number;
  variantSku: string;
  size: string;
  color: string;
  stockQuantity: number;
  isAvailable: boolean;
  /** Nullable en base (`location_code VARCHAR(32) NULL`). */
  locationCode: string | null;
  updatedAt: string;
}

export interface ProductSummary {
  id: number;
  sku: string;
  name: string;
  brand: string;
  category: string;
  /** Nullable en base (`image_url VARCHAR(512) NULL`). */
  imageUrl: string | null;
}

export interface VariantWithProduct extends Variant {
  product: ProductSummary;
}

export interface Product extends ProductSummary {
  storeId: number;
  createdAt: string;
  variants: Variant[];
}

export type ActiveTicketStatus =
  | "PENDING"
  | "FOUND"
  | "ALTERNATIVE_PROPOSED"
  | "ALTERNATIVE_ACCEPTED"
  | "ALTERNATIVE_DECLINED";

export type TerminalTicketStatus = "OUT_OF_STOCK" | "COMPLETED" | "CANCELLED";

export type TicketStatus = ActiveTicketStatus | TerminalTicketStatus;

export interface Ticket {
  id: number;
  storeId: number;
  ticketNumber: number;
  requestedVariantId: number;
  alternativeVariantId: number | null;
  associateName: string;
  zoneLabel: string;
  status: TicketStatus;
  runnerName: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  /** Vues dénormalisées : absentes de la réponse `/out-of-stock` (§4.8). */
  requestedVariant?: VariantWithProduct;
  alternativeVariant?: VariantWithProduct | null;
}

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "STORE_NOT_FOUND"
  | "PRODUCT_NOT_FOUND"
  | "VARIANT_NOT_FOUND"
  | "TICKET_NOT_FOUND"
  | "VARIANT_OUT_OF_STOCK"
  | "INVALID_TICKET_TRANSITION"
  | "ALTERNATIVE_INVALID"
  | "TICKET_ALREADY_RESOLVED"
  | "INTERNAL_ERROR";

export interface ApiErrorResponse {
  code: ApiErrorCode;
  message: string;
  timestamp: string;
}

export interface HealthResponse {
  status: string;
  timestamp: string;
}

export interface ProductsResponse {
  storeId: number;
  items: Product[];
}

export interface AlternativesResponse {
  productId: number;
  excludeVariantId: number;
  items: Variant[];
}

export interface TicketsResponse {
  storeId: number;
  status: TicketStatus | "ACTIVE";
  items: Ticket[];
}

export interface OutOfStockResponse {
  ticket: Ticket;
  variant: Variant;
}

export interface ProductsQuery {
  q?: string;
  category?: string;
  inStockOnly?: boolean;
}

export interface CreateTicketRequest {
  storeId: number;
  requestedVariantId: number;
  associateName: string;
  zoneLabel: string;
}

/** Au moins un des deux champs est requis (§4.4). */
export type PatchStockRequest =
  | { stockQuantity: number; isAvailable?: boolean }
  | { stockQuantity?: number; isAvailable: boolean };

export interface WsEnvelope<T, K extends string = string> {
  type: K;
  storeId: number;
  occurredAt: string;
  payload: T;
}

export type TicketWsEvent = WsEnvelope<Ticket, "TICKET_CREATED" | "TICKET_UPDATED">;
export type InventoryWsEvent = WsEnvelope<Variant, "INVENTORY_UPDATED">;
