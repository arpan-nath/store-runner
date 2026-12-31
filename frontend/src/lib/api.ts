import { API_URL } from "@/lib/config";
import { expireSession, loadSession } from "@/lib/session";
import type {
  AlternativesResponse,
  ApiErrorCode,
  ApiErrorResponse,
  CancelByClientRequestResponse,
  CreateProductRequest,
  CreateStaffRequest,
  CreateTicketRequest,
  CreateVariantRequest,
  DailyStatsResponse,
  HealthResponse,
  InventoryImportRequest,
  InventoryImportResponse,
  OutOfStockResponse,
  PatchStockRequest,
  PinLoginRequest,
  PinLoginResponse,
  Product,
  ProductLookupResponse,
  ProductsQuery,
  ProductsResponse,
  PushSubscribeRequest,
  PushUnsubscribeRequest,
  StaffListResponse,
  StaffMember,
  StaffProfile,
  StoresResponse,
  Ticket,
  TicketsResponse,
  TicketStatus,
  UpdateProductRequest,
  UpdateStaffRequest,
  UpdateVariantRequest,
  VapidPublicKeyResponse,
  Variant,
} from "@/types/api";

const TIMEOUT_MS = 10_000;
/** Jusqu'à 2000 lignes écrites dans une seule transaction. */
const IMPORT_TIMEOUT_MS = 60_000;

/** `NETWORK_ERROR` : aucune réponse exploitable (hors ligne, délai dépassé, proxy). */
export type ClientErrorCode = ApiErrorCode | "NETWORK_ERROR";

const API_ERROR_CODES: Record<ApiErrorCode, true> = {
  VALIDATION_ERROR: true,
  STORE_NOT_FOUND: true,
  PRODUCT_NOT_FOUND: true,
  VARIANT_NOT_FOUND: true,
  TICKET_NOT_FOUND: true,
  VARIANT_OUT_OF_STOCK: true,
  INVALID_TICKET_TRANSITION: true,
  ALTERNATIVE_INVALID: true,
  TICKET_ALREADY_RESOLVED: true,
  TICKET_CONFLICT: true,
  IDEMPOTENCY_KEY_REUSED: true,
  REQUEST_CANCELLED: true,
  TICKET_ALREADY_CLAIMED: true,
  INVALID_CREDENTIALS: true,
  RATE_LIMITED: true,
  UNAUTHORIZED: true,
  FORBIDDEN: true,
  PIN_ALREADY_IN_USE: true,
  STAFF_NAME_EXISTS: true,
  STAFF_NOT_FOUND: true,
  LAST_MANAGER_REQUIRED: true,
  PRODUCT_SKU_EXISTS: true,
  VARIANT_CONFLICT: true,
  INTERNAL_ERROR: true,
};

export class ApiClientError extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly timestamp: string;
  /** Réponse reçue, mais pas écrite par l'API : page HTML ou corps vide d'un proxy. */
  readonly foreign: boolean;

  constructor(
    status: number,
    body: { code: ClientErrorCode; message: string; timestamp: string },
    foreign = false,
  ) {
    super(body.message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = body.code;
    this.timestamp = body.timestamp;
    this.foreign = foreign;
  }
}

/** Session refusée par le serveur ; ne concerne jamais un PIN incorrect. */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiClientError && error.code === "UNAUTHORIZED";
}

function isApiError(value: unknown): value is ApiErrorResponse {
  if (typeof value !== "object" || value === null) return false;
  const { code, message, timestamp } = value as Record<string, unknown>;
  return (
    typeof code === "string" &&
    Object.hasOwn(API_ERROR_CODES, code) &&
    typeof message === "string" &&
    typeof timestamp === "string"
  );
}

/** Filtres de sécurité et proxys répondent souvent sans corps JSON : le statut suffit. */
const CODE_BY_STATUS: Partial<Record<number, ApiErrorCode>> = {
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  429: "RATE_LIMITED",
};

function parseBody(text: string, status: number, allowEmpty = false): unknown {
  if (allowEmpty && text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch (cause) {
    if (status in CODE_BY_STATUS) return undefined;
    throw cause;
  }
}

type QueryValue = string | number | boolean | undefined;

function buildUrl(path: string, query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const search = params.toString();
  return `${API_URL}/api/v1${path}${search ? `?${search}` : ""}`;
}

async function request<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: {
    query?: Record<string, QueryValue>;
    body?: object;
    /** Réponse sans contenu attendue (204, ou 2xx au corps vide). */
    allowEmpty?: boolean;
    /** Endpoint public : aucun jeton envoyé, un 401 ne ferme pas la session. */
    isPublic?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const token = options.isPublic ? undefined : loadSession()?.token;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  let payload: unknown;
  let received = false;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    received = true;
    payload = parseBody(text, response.status, options.allowEmpty);
  } catch (cause) {
    throw new ApiClientError(
      0,
      {
        code: "NETWORK_ERROR",
        message: cause instanceof Error ? cause.message : "Network error",
        timestamp: new Date().toISOString(),
      },
      received,
    );
  }

  if (!response.ok) {
    if (response.status === 401 && !options.isPublic) {
      if (token) expireSession(token);
      throw new ApiClientError(401, {
        code: "UNAUTHORIZED",
        message: isApiError(payload) ? payload.message : "HTTP 401",
        timestamp: isApiError(payload) ? payload.timestamp : new Date().toISOString(),
      });
    }
    throw new ApiClientError(
      response.status,
      isApiError(payload)
        ? payload
        : {
            code: CODE_BY_STATUS[response.status] ?? "INTERNAL_ERROR",
            message: `HTTP ${response.status}`,
            timestamp: new Date().toISOString(),
          },
      !isApiError(payload),
    );
  }
  return payload as T;
}

export function getHealth(timeoutMs?: number): Promise<HealthResponse> {
  return request("GET", "/health", { isPublic: true, timeoutMs });
}

export function getStores(): Promise<StoresResponse> {
  return request("GET", "/stores", { isPublic: true });
}

export function pinLogin(body: PinLoginRequest): Promise<PinLoginResponse> {
  return request("POST", "/auth/pin-login", { body, isPublic: true });
}

/** Accepte le profil à plat (contrat) ou enveloppé dans `{ staff }`. */
export async function getMe(): Promise<StaffProfile> {
  const data = await request<StaffProfile | { staff: StaffProfile }>("GET", "/auth/me");
  return "staff" in data ? data.staff : data;
}

export function getProducts(
  storeId: number,
  params: ProductsQuery = {},
): Promise<ProductsResponse> {
  return request("GET", "/products", { query: { storeId, ...params } });
}

export function getProductAlternatives(
  productId: number,
  excludeVariantId: number,
): Promise<AlternativesResponse> {
  return request("GET", `/products/${productId}/alternatives`, { query: { excludeVariantId } });
}

export function patchVariantStock(variantId: number, body: PatchStockRequest): Promise<Variant> {
  return request("PATCH", `/variants/${variantId}/stock`, { body });
}

export function getTickets(
  storeId: number,
  status: TicketStatus | "ACTIVE" = "ACTIVE",
): Promise<TicketsResponse> {
  return request("GET", "/tickets", { query: { storeId, status } });
}

export function createTicket(body: CreateTicketRequest): Promise<Ticket> {
  return request("POST", "/tickets", { body });
}

export function markTicketFound(ticketId: number, runnerName: string): Promise<Ticket> {
  return request("POST", `/tickets/${ticketId}/found`, { body: { runnerName } });
}

export function markTicketOutOfStock(
  ticketId: number,
  runnerName: string,
): Promise<OutOfStockResponse> {
  return request("POST", `/tickets/${ticketId}/out-of-stock`, { body: { runnerName } });
}

export function proposeTicketAlternative(
  ticketId: number,
  runnerName: string,
  alternativeVariantId: number,
): Promise<Ticket> {
  return request("POST", `/tickets/${ticketId}/propose-alternative`, {
    body: { runnerName, alternativeVariantId },
  });
}

export function respondToAlternative(ticketId: number, accepted: boolean): Promise<Ticket> {
  return request("POST", `/tickets/${ticketId}/alternative-response`, { body: { accepted } });
}

export function completeTicket(ticketId: number, runnerName?: string): Promise<Ticket> {
  return request("POST", `/tickets/${ticketId}/complete`, {
    body: runnerName ? { runnerName } : {},
  });
}

/** Annule une demande par sa clé, même si le serveur ne l'a jamais reçue (§4.22). */
export function cancelByClientRequest(
  clientRequestId: string,
): Promise<CancelByClientRequestResponse> {
  return request(
    "POST",
    `/tickets/by-client-request/${encodeURIComponent(clientRequestId)}/cancel`,
  );
}

/** Repli pour un ticket sans `clientRequestId` (§4.13). */
export function cancelTicket(ticketId: number, associateName: string): Promise<Ticket> {
  return request("POST", `/tickets/${ticketId}/cancel`, { body: { associateName } });
}

export function lookupProductByCode(
  storeId: number,
  code: string,
): Promise<ProductLookupResponse> {
  return request(
    "GET",
    `/products/lookup?storeId=${storeId}&code=${encodeURIComponent(code.trim())}`,
  );
}

export function getDailyStats(storeId: number): Promise<DailyStatsResponse> {
  return request("GET", `/stores/${storeId}/stats/today`);
}

export function getVapidPublicKey(): Promise<VapidPublicKeyResponse> {
  return request("GET", "/push/vapid-public-key");
}

export function subscribePush(body: PushSubscribeRequest): Promise<void> {
  return request("POST", "/push/subscribe", { body, allowEmpty: true });
}

export function unsubscribePush(body: PushUnsubscribeRequest): Promise<void> {
  return request("DELETE", "/push/subscribe", { body, allowEmpty: true });
}

export function getStaff(): Promise<StaffListResponse> {
  return request("GET", "/admin/staff");
}

export function createStaff(body: CreateStaffRequest): Promise<StaffMember> {
  return request("POST", "/admin/staff", { body });
}

export function updateStaff(staffId: number, body: UpdateStaffRequest): Promise<StaffMember> {
  return request("PATCH", `/admin/staff/${staffId}`, { body });
}

export function createProduct(body: CreateProductRequest): Promise<Product> {
  return request("POST", "/admin/products", { body });
}

export function updateProduct(productId: number, body: UpdateProductRequest): Promise<Product> {
  return request("PATCH", `/admin/products/${productId}`, { body });
}

export function createVariant(productId: number, body: CreateVariantRequest): Promise<Variant> {
  return request("POST", `/admin/products/${productId}/variants`, { body });
}

export function updateVariant(variantId: number, body: UpdateVariantRequest): Promise<Variant> {
  return request("PATCH", `/admin/variants/${variantId}`, { body });
}

export function importInventory(body: InventoryImportRequest): Promise<InventoryImportResponse> {
  return request("POST", "/admin/inventory/import", { body, timeoutMs: IMPORT_TIMEOUT_MS });
}
