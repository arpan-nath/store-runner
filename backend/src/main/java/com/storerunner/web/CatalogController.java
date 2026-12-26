package com.storerunner.web;

import com.storerunner.service.CatalogService;
import com.storerunner.web.dto.AlternativesResponse;
import com.storerunner.web.dto.ProductListResponse;
import com.storerunner.web.dto.ProductLookupResponse;
import com.storerunner.web.dto.StockUpdateRequest;
import com.storerunner.web.dto.VariantResponse;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class CatalogController {

    private final CatalogService catalog;

    public CatalogController(CatalogService catalog) {
        this.catalog = catalog;
    }

    @GetMapping("/products")
    ProductListResponse products(
            @RequestParam Long storeId,
            @RequestParam(defaultValue = "") String q,
            @RequestParam(required = false) String category,
            @RequestParam(defaultValue = "false") boolean inStockOnly) {
        return catalog.search(storeId, q, category, inStockOnly);
    }

    @GetMapping("/products/lookup")
    ProductLookupResponse lookup(@RequestParam Long storeId, @RequestParam String code) {
        return catalog.lookup(storeId, code);
    }

    @GetMapping("/products/{productId}/alternatives")
    AlternativesResponse alternatives(@PathVariable long productId, @RequestParam Long excludeVariantId) {
        return catalog.alternatives(productId, excludeVariantId);
    }

    @PatchMapping("/variants/{variantId}/stock")
    VariantResponse updateStock(@PathVariable long variantId, @Valid @RequestBody StockUpdateRequest request) {
        return catalog.updateStock(variantId, request);
    }
}
