package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

/** {@code isAvailable} omis : disponible si le stock est positif (§4.4). */
public record CreateVariantRequest(
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String variantSku,
        @NotBlank(message = "requis") @Size(max = 32, message = "32 caractères maximum") String size,
        @NotBlank(message = "requis") @Size(max = 64, message = "64 caractères maximum") String color,
        @NotNull(message = "requis") @PositiveOrZero(message = "doit être supérieur ou égal à 0")
        Integer stockQuantity,
        Boolean isAvailable,
        @Size(max = 32, message = "32 caractères maximum") String locationCode) {

    public CreateVariantRequest {
        variantSku = variantSku == null ? null : variantSku.strip();
        size = size == null ? null : size.strip();
        color = color == null ? null : color.strip();
        locationCode = locationCode == null || locationCode.isBlank() ? null : locationCode.strip();
    }
}
