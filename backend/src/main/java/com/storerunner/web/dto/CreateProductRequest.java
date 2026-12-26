package com.storerunner.web.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

public record CreateProductRequest(
        @NotBlank(message = "requis") @Size(max = 64, message = "64 caractères maximum") String sku,
        @NotBlank(message = "requis") @Size(max = 180, message = "180 caractères maximum") String name,
        @NotBlank(message = "requis") @Size(max = 120, message = "120 caractères maximum") String brand,
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String category,
        @Size(max = 512, message = "512 caractères maximum") String imageUrl,
        List<@NotNull(message = "requis") @Valid CreateVariantRequest> variants) {

    public CreateProductRequest {
        sku = sku == null ? null : sku.strip();
        name = name == null ? null : name.strip();
        brand = brand == null ? null : brand.strip();
        category = category == null ? null : category.strip();
        imageUrl = imageUrl == null || imageUrl.isBlank() ? null : imageUrl.strip();
        variants = variants == null ? List.of() : variants;
    }
}
