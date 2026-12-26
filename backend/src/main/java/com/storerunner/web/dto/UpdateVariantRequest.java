package com.storerunner.web.dto;

import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

/** Champ absent ou {@code null} : inchangé. {@code locationCode} vide : effacé. */
public record UpdateVariantRequest(
        @Size(min = 1, max = 80, message = "1 à 80 caractères") String variantSku,
        @Size(min = 1, max = 32, message = "1 à 32 caractères") String size,
        @Size(min = 1, max = 64, message = "1 à 64 caractères") String color,
        @PositiveOrZero(message = "doit être supérieur ou égal à 0") Integer stockQuantity,
        Boolean isAvailable,
        @Size(max = 32, message = "32 caractères maximum") String locationCode) {

    public UpdateVariantRequest {
        variantSku = variantSku == null ? null : variantSku.strip();
        size = size == null ? null : size.strip();
        color = color == null ? null : color.strip();
        locationCode = locationCode == null ? null : locationCode.strip();
    }

    public boolean isEmpty() {
        return variantSku == null && size == null && color == null && stockQuantity == null && isAvailable == null
                && locationCode == null;
    }
}
