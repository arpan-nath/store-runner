const DEFAULT_API_URL = "http://localhost:8080";

export function normalizeApiUrl(raw: string | undefined): string {
  return (raw?.trim() || DEFAULT_API_URL).replace(/\/+$/, "");
}

/** `http(s)://` devient `ws(s)://` ; sans URL explicite, dérive de l'API + `/ws`. */
export function resolveWsUrl(rawWs: string | undefined, apiUrl: string): string {
  const url = rawWs?.trim() || `${normalizeApiUrl(apiUrl)}/ws`;
  return url.replace(/^http(s?):\/\//i, "ws$1://");
}

export function parseStoreId(raw: string | undefined): number {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : 1;
}

export const API_URL = normalizeApiUrl(process.env.NEXT_PUBLIC_API_URL);
export const WS_URL = resolveWsUrl(process.env.NEXT_PUBLIC_WS_URL, API_URL);
export const STORE_ID = parseStoreId(process.env.NEXT_PUBLIC_STORE_ID);
