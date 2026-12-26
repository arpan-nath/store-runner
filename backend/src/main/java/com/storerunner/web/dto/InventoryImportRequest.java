package com.storerunner.web.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * Les lignes ne portent aucune contrainte de validation : leurs erreurs sont renvoyées ligne par ligne
 * dans {@link InventoryImportResponse}, pas en {@code 400}.
 */
public record InventoryImportRequest(
        ImportMode mode,
        Boolean dryRun,
        @NotEmpty(message = "requis, au moins une ligne") @Size(max = 2000, message = "2000 lignes maximum")
        List<Item> items) {

    public InventoryImportRequest {
        mode = mode == null ? ImportMode.UPSERT : mode;
        dryRun = dryRun != null && dryRun;
    }

    /** Espaces de bord retirés ; un texte vide équivaut à un champ absent. */
    public record Item(
            String sku,
            String name,
            String brand,
            String category,
            String variantSku,
            String size,
            String color,
            Integer stockQuantity,
            String locationCode,
            String imageUrl) {

        /** Remplace un élément {@code null} de la liste. */
        public static final Item EMPTY = new Item(null, null, null, null, null, null, null, null, null, null);

        public Item {
            sku = strip(sku);
            name = strip(name);
            brand = strip(brand);
            category = strip(category);
            variantSku = strip(variantSku);
            size = strip(size);
            color = strip(color);
            locationCode = strip(locationCode);
            imageUrl = strip(imageUrl);
        }

        private static String strip(String value) {
            return value == null || value.isBlank() ? null : value.strip();
        }
    }
}
