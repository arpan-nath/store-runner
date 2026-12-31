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
  /** Clé de la demande (§4.6), en minuscules ; `null` pour un ticket créé sans clé. */
  clientRequestId: string | null;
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
  | "TICKET_CONFLICT"
  | "IDEMPOTENCY_KEY_REUSED"
  | "REQUEST_CANCELLED"
  | "TICKET_ALREADY_CLAIMED"
  | "INVALID_CREDENTIALS"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "PIN_ALREADY_IN_USE"
  | "STAFF_NAME_EXISTS"
  | "STAFF_NOT_FOUND"
  | "LAST_MANAGER_REQUIRED"
  | "PRODUCT_SKU_EXISTS"
  | "VARIANT_CONFLICT"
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
  /** UUID généré avant le premier envoi : un renvoi identique rend le même ticket. */
  clientRequestId: string;
  storeId: number;
  requestedVariantId: number;
  associateName: string;
  zoneLabel: string;
}

/** Annulation par clé (§4.22). */
export type CancelByClientRequestResponse =
  | { clientRequestId: string; outcome: "CANCELLED"; ticket: Ticket }
  | { clientRequestId: string; outcome: "CANCELLED_BEFORE_CREATION"; ticket: null };

/** Au moins un des deux champs est requis (§4.4). */
export type PatchStockRequest =
  | { stockQuantity: number; isAvailable?: boolean }
  | { stockQuantity?: number; isAvailable: boolean };

export interface ProductLookupResponse {
  product: Product;
  /** `null` quand le code désigne le modèle et non une taille / couleur précise. */
  matchedVariantId: number | null;
}

export interface VapidPublicKeyResponse {
  enabled: boolean;
  publicKey: string | null;
}

export type PushRole = "RUNNER" | "ASSOCIATE";

export interface PushSubscribeRequest {
  storeId: number;
  role: PushRole;
  subscriberName?: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushUnsubscribeRequest {
  endpoint: string;
}

export interface TopOutOfStockVariant {
  variantId: number;
  productName: string;
  size: string;
  color: string;
  variantSku: string;
  count: number;
}

export interface DailyStatsResponse {
  storeId: number;
  date: string;
  totalTickets: number;
  activeTickets: number;
  foundCount: number;
  completedCount: number;
  outOfStockCount: number;
  alternativeProposedCount: number;
  alternativeAcceptedCount: number;
  cancelledCount: number;
  avgResponseSeconds: number | null;
  outOfStockRate: number;
  topOutOfStockVariants: TopOutOfStockVariant[];
}

export type StaffRole = "ASSOCIATE" | "RUNNER" | "MANAGER";

export interface StoreSummary {
  id: number;
  code: string;
  name: string;
}

export interface StoresResponse {
  items: StoreSummary[];
}

export interface StaffProfile {
  id: number;
  storeId: number;
  storeCode: string;
  storeName: string;
  name: string;
  role: StaffRole;
}

export interface PinLoginRequest {
  storeCode: string;
  pin: string;
}

export interface PinLoginResponse {
  token: string;
  expiresAt: string;
  staff: StaffProfile;
}

export interface StaffMember {
  id: number;
  storeId: number;
  name: string;
  role: StaffRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StaffListResponse {
  storeId: number;
  items: StaffMember[];
}

export interface CreateStaffRequest {
  name: string;
  role: StaffRole;
  pin: string;
}

export interface UpdateStaffRequest {
  name?: string;
  role?: StaffRole;
  pin?: string;
  isActive?: boolean;
}

export interface CreateVariantRequest {
  variantSku: string;
  size: string;
  color: string;
  stockQuantity: number;
  isAvailable?: boolean;
  locationCode?: string;
}

export type UpdateVariantRequest = Partial<CreateVariantRequest>;

export interface CreateProductRequest {
  sku: string;
  name: string;
  brand: string;
  category: string;
  imageUrl?: string;
  variants?: CreateVariantRequest[];
}

export type UpdateProductRequest = Partial<Omit<CreateProductRequest, "variants">>;

export type InventoryImportMode = "UPSERT" | "STOCK_ONLY";

export interface InventoryImportItem {
  sku?: string;
  name?: string;
  brand?: string;
  category?: string;
  variantSku: string;
  size?: string;
  color?: string;
  stockQuantity: number;
  locationCode?: string | null;
  imageUrl?: string | null;
}

export interface InventoryImportRequest {
  mode: InventoryImportMode;
  dryRun: boolean;
  items: InventoryImportItem[];
}

export interface InventoryImportRowError {
  row: number;
  variantSku: string;
  code: string;
  message: string;
}

export interface InventoryImportResponse {
  applied: boolean;
  dryRun: boolean;
  mode: InventoryImportMode;
  totalRows: number;
  productsCreated: number;
  variantsCreated: number;
  variantsUpdated: number;
  skipped: number;
  errors: InventoryImportRowError[];
}

export interface WsEnvelope<T, K extends string = string> {
  type: K;
  storeId: number;
  occurredAt: string;
  payload: T;
}

export type TicketWsEvent = WsEnvelope<Ticket, "TICKET_CREATED" | "TICKET_UPDATED">;
export type InventoryWsEvent = WsEnvelope<Variant, "INVENTORY_UPDATED">;
