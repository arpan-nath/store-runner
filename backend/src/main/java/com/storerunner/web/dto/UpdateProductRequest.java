package com.storerunner.web.dto;

import jakarta.validation.constraints.Size;

/** Champ absent ou {@code null} : inchangé. {@code imageUrl} vide : effacée. */
public record UpdateProductRequest(
        @Size(min = 1, max = 64, message = "1 à 64 caractères") String sku,
        @Size(min = 1, max = 180, message = "1 à 180 caractères") String name,
        @Size(min = 1, max = 120, message = "1 à 120 caractères") String brand,
        @Size(min = 1, max = 80, message = "1 à 80 caractères") String category,
        @Size(max = 512, message = "512 caractères maximum") String imageUrl) {

    public UpdateProductRequest {
        sku = sku == null ? null : sku.strip();
        name = name == null ? null : name.strip();
        brand = brand == null ? null : brand.strip();
        category = category == null ? null : category.strip();
        imageUrl = imageUrl == null ? null : imageUrl.strip();
    }

    public boolean isEmpty() {
        return sku == null && name == null && brand == null && category == null && imageUrl == null;
    }
}
