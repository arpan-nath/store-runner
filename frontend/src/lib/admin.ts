import type {
  CreateVariantRequest,
  Product,
  StaffMember,
  UpdateProductRequest,
  UpdateStaffRequest,
  UpdateVariantRequest,
  StaffRole,
  Variant,
} from "@/types/api";

export { importInventory } from "@/lib/api";

export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 6;

export function isValidPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

export interface StaffDraft {
  name: string;
  role: StaffRole;
  /** Vide en modification : le PIN actuel est conservé. */
  pin: string;
}

export function staffPatch(member: StaffMember, draft: StaffDraft): UpdateStaffRequest {
  const patch: UpdateStaffRequest = {};
  const name = draft.name.trim();
  if (name !== member.name) patch.name = name;
  if (draft.role !== member.role) patch.role = draft.role;
  if (draft.pin) patch.pin = draft.pin;
  return patch;
}

export interface ProductDraft {
  sku: string;
  name: string;
  brand: string;
  category: string;
  imageUrl: string;
}

export function productDraft(product?: Product): ProductDraft {
  return {
    sku: product?.sku ?? "",
    name: product?.name ?? "",
    brand: product?.brand ?? "",
    category: product?.category ?? "",
    imageUrl: product?.imageUrl ?? "",
  };
}

function trimDraft(draft: ProductDraft): ProductDraft {
  return {
    sku: draft.sku.trim(),
    name: draft.name.trim(),
    brand: draft.brand.trim(),
    category: draft.category.trim(),
    imageUrl: draft.imageUrl.trim(),
  };
}

export function isProductComplete(draft: ProductDraft): boolean {
  const { sku, name, brand, category } = trimDraft(draft);
  return Boolean(sku && name && brand && category);
}

/** `next/image` lève une erreur sur une adresse mal formée : on la refuse à la saisie. */
export function isValidImageUrl(value: string): boolean {
  const url = value.trim();
  return url === "" || (/^https?:\/\//i.test(url) && URL.canParse(url));
}

export function productFields(draft: ProductDraft) {
  const { imageUrl, ...fields } = trimDraft(draft);
  return imageUrl ? { ...fields, imageUrl } : fields;
}

/** Seuls les champs modifiés ; une image effacée est envoyée comme chaîne vide. */
export function productPatch(product: Product, draft: ProductDraft): UpdateProductRequest {
  const before = productDraft(product);
  const after = trimDraft(draft);
  const patch: UpdateProductRequest = {};
  for (const key of ["sku", "name", "brand", "category", "imageUrl"] as const) {
    if (after[key] !== before[key]) patch[key] = after[key];
  }
  return patch;
}

export interface VariantDraft {
  variantSku: string;
  size: string;
  color: string;
  stockQuantity: string;
  isAvailable: boolean;
  locationCode: string;
}

export function variantDraft(variant?: Variant): VariantDraft {
  return {
    variantSku: variant?.variantSku ?? "",
    size: variant?.size ?? "",
    color: variant?.color ?? "",
    stockQuantity: String(variant?.stockQuantity ?? 0),
    isAvailable: variant?.isAvailable ?? true,
    locationCode: variant?.locationCode ?? "",
  };
}

/** `null` si un champ requis manque ou si la quantité n'est pas un entier positif ou nul. */
export function parseVariantDraft(draft: VariantDraft): CreateVariantRequest | null {
  const variantSku = draft.variantSku.trim();
  const size = draft.size.trim();
  const color = draft.color.trim();
  const quantity = draft.stockQuantity.trim();
  const locationCode = draft.locationCode.trim();
  if (!variantSku || !size || !color || !/^\d{1,9}$/.test(quantity)) return null;
  return {
    variantSku,
    size,
    color,
    stockQuantity: Number(quantity),
    isAvailable: draft.isAvailable,
    ...(locationCode ? { locationCode } : {}),
  };
}

/** Seuls les champs modifiés ; un emplacement effacé est envoyé comme chaîne vide. */
export function variantPatch(variant: Variant, next: CreateVariantRequest): UpdateVariantRequest {
  const patch: UpdateVariantRequest = {};
  if (next.variantSku !== variant.variantSku) patch.variantSku = next.variantSku;
  if (next.size !== variant.size) patch.size = next.size;
  if (next.color !== variant.color) patch.color = next.color;
  const locationCode = next.locationCode ?? "";
  if (locationCode !== (variant.locationCode ?? "")) patch.locationCode = locationCode;
  if (next.stockQuantity !== variant.stockQuantity) {
    patch.stockQuantity = next.stockQuantity;
    // Explicite : sans ce champ, le serveur peut déduire la disponibilité du stock (§4.4).
    patch.isAvailable = next.isAvailable;
  } else if (next.isAvailable !== variant.isAvailable) {
    patch.isAvailable = next.isAvailable;
  }
  return patch;
}
