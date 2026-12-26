package com.storerunner.web.dto;

/** {@code matchedVariantId} null : le code désigne le produit, pas une variante précise. */
public record ProductLookupResponse(ProductResponse product, Long matchedVariantId) {}
