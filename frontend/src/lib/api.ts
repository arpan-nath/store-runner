import { API_URL } from "@/lib/config";
import type {
  AlternativesResponse,
  ApiErrorCode,
  ApiErrorResponse,
  CreateTicketRequest,
  DailyStatsResponse,
  HealthResponse,
  OutOfStockResponse,
  PatchStockRequest,
  ProductLookupResponse,
  ProductsQuery,
  ProductsResponse,
  PushSubscribeRequest,
  PushUnsubscribeRequest,
  Ticket,
  TicketsResponse,
  TicketStatus,
  VapidPublicKeyResponse,
  Variant,
} from "@/types/api";

const TIMEOUT_MS = 10_000;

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
  INTERNAL_ERROR: true,
};

export class ApiClientError extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly timestamp: string;

  constructor(status: number, body: { code: ClientErrorCode; message: string; timestamp: string }) {
    super(body.message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = body.code;
    this.timestamp = body.timestamp;
  }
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
  } = {},
): Promise<T> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: options.body
        ? { Accept: "application/json", "Content-Type": "application/json" }
        : { Accept: "application/json" },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    payload = options.allowEmpty && text.trim() === "" ? undefined : JSON.parse(text);
  } catch (cause) {
    throw new ApiClientError(0, {
      code: "NETWORK_ERROR",
      message: cause instanceof Error ? cause.message : "Network error",
      timestamp: new Date().toISOString(),
    });
  }

  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      isApiError(payload)
        ? payload
        : {
            code: "INTERNAL_ERROR",
            message: `HTTP ${response.status}`,
            timestamp: new Date().toISOString(),
          },
    );
  }
  return payload as T;
}

export function getHealth(): Promise<HealthResponse> {
  return request("GET", "/health");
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
