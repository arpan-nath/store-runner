package com.storerunner.web.dto;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import com.storerunner.domain.Product;
import com.storerunner.domain.ProductVariant;

/** Variante dénormalisée avec son produit, pour l'affichage KDS (§4.5). */
public record TicketVariantResponse(@JsonUnwrapped VariantResponse variant, ProductSummary product) {

    public record ProductSummary(long id, String sku, String name, String brand, String category, String imageUrl) {}

    public static TicketVariantResponse from(ProductVariant v) {
        Product p = v.getProduct();
        return new TicketVariantResponse(VariantResponse.from(v),
                new ProductSummary(p.getId(), p.getSku(), p.getName(), p.getBrand(), p.getCategory(), p.getImageUrl()));
    }
}
