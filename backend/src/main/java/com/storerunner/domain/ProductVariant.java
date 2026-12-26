package com.storerunner.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "product_variants")
public class ProductVariant {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "product_id")
    private Product product;

    private String variantSku;
    private String size;
    private String color;
    private int stockQuantity;

    @Column(name = "is_available")
    private boolean available;

    private String locationCode;
    private Instant updatedAt;

    protected ProductVariant() {}

    public ProductVariant(Product product, String variantSku, String size, String color, String locationCode,
            int stockQuantity, boolean available, Instant now) {
        this.product = product;
        describe(variantSku, size, color, locationCode);
        changeStock(stockQuantity, available, now);
    }

    public final void describe(String newVariantSku, String newSize, String newColor, String newLocationCode) {
        this.variantSku = newVariantSku;
        this.size = newSize;
        this.color = newColor;
        this.locationCode = newLocationCode;
    }

    /** Garde-fou stock (§2.1). */
    public boolean isRequestable() {
        return stockQuantity > 0 && available;
    }

    public final void changeStock(int newStockQuantity, boolean newAvailable, Instant now) {
        this.stockQuantity = newStockQuantity;
        this.available = newAvailable;
        this.updatedAt = now;
    }

    public Long getId() {
        return id;
    }

    public Product getProduct() {
        return product;
    }

    public String getVariantSku() {
        return variantSku;
    }

    public String getSize() {
        return size;
    }

    public String getColor() {
        return color;
    }

    public int getStockQuantity() {
        return stockQuantity;
    }

    public boolean isAvailable() {
        return available;
    }

    public String getLocationCode() {
        return locationCode;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
