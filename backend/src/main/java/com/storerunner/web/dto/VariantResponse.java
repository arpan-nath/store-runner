package com.storerunner.web.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.storerunner.domain.ProductVariant;
import java.time.Instant;

public record VariantResponse(
        long id,
        long productId,
        String variantSku,
        String size,
        String color,
        int stockQuantity,
        @JsonProperty("isAvailable") boolean isAvailable,
        String locationCode,
        Instant updatedAt) {

    public static VariantResponse from(ProductVariant v) {
        return new VariantResponse(v.getId(), v.getProduct().getId(), v.getVariantSku(), v.getSize(), v.getColor(),
                v.getStockQuantity(), v.isAvailable(), v.getLocationCode(), v.getUpdatedAt());
    }
}
