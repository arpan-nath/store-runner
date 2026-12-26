package com.storerunner.web.dto;

import com.storerunner.domain.Product;
import java.time.Instant;
import java.util.List;

public record ProductResponse(
        long id,
        long storeId,
        String sku,
        String name,
        String brand,
        String category,
        String imageUrl,
        Instant createdAt,
        List<VariantResponse> variants) {

    public static ProductResponse from(Product p, List<VariantResponse> variants) {
        return new ProductResponse(p.getId(), p.getStoreId(), p.getSku(), p.getName(), p.getBrand(), p.getCategory(),
                p.getImageUrl(), p.getCreatedAt(), variants);
    }
}
