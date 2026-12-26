package com.storerunner.web;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.service.CatalogAdminService;
import com.storerunner.service.InventoryImportService;
import com.storerunner.web.dto.CreateProductRequest;
import com.storerunner.web.dto.CreateVariantRequest;
import com.storerunner.web.dto.InventoryImportRequest;
import com.storerunner.web.dto.InventoryImportResponse;
import com.storerunner.web.dto.ProductResponse;
import com.storerunner.web.dto.UpdateProductRequest;
import com.storerunner.web.dto.UpdateVariantRequest;
import com.storerunner.web.dto.VariantResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Réservé à MANAGER : aucune méthode ne porte {@code @AllowedRoles}. */
@RestController
@RequestMapping("/api/v1/admin")
public class AdminCatalogController {

    private final CatalogAdminService catalog;
    private final InventoryImportService inventory;

    public AdminCatalogController(CatalogAdminService catalog, InventoryImportService inventory) {
        this.catalog = catalog;
        this.inventory = inventory;
    }

    @PostMapping("/products")
    @ResponseStatus(HttpStatus.CREATED)
    ProductResponse createProduct(AuthenticatedStaff manager, @Valid @RequestBody CreateProductRequest request) {
        return catalog.createProduct(manager.storeId(), request);
    }

    @PatchMapping("/products/{productId}")
    ProductResponse updateProduct(AuthenticatedStaff manager, @PathVariable long productId,
            @Valid @RequestBody UpdateProductRequest request) {
        return catalog.updateProduct(manager, productId, request);
    }

    @PostMapping("/products/{productId}/variants")
    @ResponseStatus(HttpStatus.CREATED)
    VariantResponse createVariant(AuthenticatedStaff manager, @PathVariable long productId,
            @Valid @RequestBody CreateVariantRequest request) {
        return catalog.createVariant(manager, productId, request);
    }

    @PatchMapping("/variants/{variantId}")
    VariantResponse updateVariant(AuthenticatedStaff manager, @PathVariable long variantId,
            @Valid @RequestBody UpdateVariantRequest request) {
        return catalog.updateVariant(manager, variantId, request);
    }

    /** {@code 200} même si des lignes sont en erreur : {@code applied} dit si l'import a été écrit. */
    @PostMapping("/inventory/import")
    InventoryImportResponse importInventory(AuthenticatedStaff manager,
            @Valid @RequestBody InventoryImportRequest request) {
        return inventory.importInventory(manager.storeId(), request);
    }
}
