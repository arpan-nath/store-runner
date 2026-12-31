import { ApiClientError, type ClientErrorCode } from "@/lib/api";
import type { Product, StaffProfile, Ticket, Variant, VariantWithProduct } from "@/types/api";

export const TOKEN = "jwt-camille";

export function makeStaff(overrides: Partial<StaffProfile> = {}): StaffProfile {
  return {
    id: 1,
    storeId: 1,
    storeCode: "MTL-01",
    storeName: "Montréal Centre",
    name: "Camille",
    role: "MANAGER",
    ...overrides,
  };
}

export function apiError(
  status: number,
  code: ClientErrorCode,
  message: string = code,
): ApiClientError {
  return new ApiClientError(status, { code, message, timestamp: "t" });
}

export function makeVariant(overrides: Partial<Variant> = {}): Variant {
  return {
    id: 42,
    productId: 10,
    variantSku: "NK-AIR-MAX-90-8-BLK",
    size: "8",
    color: "Noir",
    stockQuantity: 2,
    isAvailable: true,
    locationCode: "B-12",
    updatedAt: "2026-12-26T01:00:00.000Z",
    ...overrides,
  };
}

export function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 10,
    storeId: 1,
    sku: "NK-AIR-MAX-90",
    name: "Air Max 90",
    brand: "Nike",
    category: "chaussures",
    imageUrl: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    variants: [
      makeVariant(),
      makeVariant({ id: 43, size: "7.5", variantSku: "NK-AIR-MAX-90-75-BLK" }),
      makeVariant({
        id: 44,
        size: "9",
        variantSku: "NK-AIR-MAX-90-9-BLK",
        stockQuantity: 0,
        isAvailable: true,
      }),
      makeVariant({
        id: 45,
        size: "10",
        variantSku: "NK-AIR-MAX-90-10-BLK",
        stockQuantity: 3,
        isAvailable: false,
      }),
    ],
    ...overrides,
  };
}

export function withProduct(variant: Variant): VariantWithProduct {
  const { id, sku, name, brand, category, imageUrl } = makeProduct();
  return { ...variant, product: { id, sku, name, brand, category, imageUrl } };
}

export function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: 100,
    storeId: 1,
    ticketNumber: 17,
    requestedVariantId: 42,
    alternativeVariantId: null,
    associateName: "Camille",
    zoneLabel: "Femme",
    status: "PENDING",
    runnerName: null,
    createdAt: "2026-12-26T02:10:00.000Z",
    updatedAt: "2026-12-26T02:10:00.000Z",
    resolvedAt: null,
    clientRequestId: null,
    requestedVariant: withProduct(makeVariant()),
    alternativeVariant: null,
    ...overrides,
  };
}

export const ALTERNATIVE = makeVariant({
  id: 43,
  size: "7.5",
  variantSku: "NK-AIR-MAX-90-75-BLK",
  locationCode: "C-03",
});

export function makeProposal(overrides: Partial<Ticket> = {}): Ticket {
  return makeTicket({
    status: "ALTERNATIVE_PROPOSED",
    alternativeVariantId: ALTERNATIVE.id,
    alternativeVariant: withProduct(ALTERNATIVE),
    runnerName: "Alex",
    ...overrides,
  });
}
