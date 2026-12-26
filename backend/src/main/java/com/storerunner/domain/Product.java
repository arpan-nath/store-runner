package com.storerunner.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "products")
public class Product {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long storeId;
    private String sku;
    private String name;
    private String brand;
    private String category;
    private String imageUrl;
    private Instant createdAt;

    protected Product() {}

    public Product(long storeId, String sku, String name, String brand, String category, String imageUrl,
            Instant now) {
        this.storeId = storeId;
        this.createdAt = now;
        update(sku, name, brand, category, imageUrl);
    }

    public final void update(
            String newSku, String newName, String newBrand, String newCategory, String newImageUrl) {
        this.sku = newSku;
        this.name = newName;
        this.brand = newBrand;
        this.category = newCategory;
        this.imageUrl = newImageUrl;
    }

    public Long getId() {
        return id;
    }

    public Long getStoreId() {
        return storeId;
    }

    public String getSku() {
        return sku;
    }

    public String getName() {
        return name;
    }

    public String getBrand() {
        return brand;
    }

    public String getCategory() {
        return category;
    }

    public String getImageUrl() {
        return imageUrl;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
