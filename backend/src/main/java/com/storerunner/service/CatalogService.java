package com.storerunner.service;

import com.storerunner.domain.Product;
import com.storerunner.domain.ProductVariant;
import com.storerunner.domain.SizeComparator;
import com.storerunner.error.ApiException;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.repository.ProductRepository;
import com.storerunner.repository.ProductVariantRepository;
import com.storerunner.repository.StoreRepository;
import com.storerunner.web.dto.AlternativesResponse;
import com.storerunner.web.dto.ProductListResponse;
import com.storerunner.web.dto.ProductLookupResponse;
import com.storerunner.web.dto.ProductResponse;
import com.storerunner.web.dto.StockUpdateRequest;
import com.storerunner.web.dto.VariantResponse;
import java.time.Clock;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Catalogue, lookup, alternatives et stock (§4.2 à §4.4, §4.12). */
@Service
public class CatalogService {

    private final StoreRepository stores;
    private final ProductRepository products;
    private final ProductVariantRepository variants;
    private final StoreEventPublisher events;
    private final Clock clock;

    public CatalogService(StoreRepository stores, ProductRepository products, ProductVariantRepository variants,
            StoreEventPublisher events, Clock clock) {
        this.stores = stores;
        this.products = products;
        this.variants = variants;
        this.events = events;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ProductListResponse search(long storeId, String q, String category, boolean inStockOnly) {
        if (!stores.existsById(storeId)) {
            throw ApiException.storeNotFound(storeId);
        }
        String categoryFilter = category == null || category.isBlank() ? null : category;
        List<Product> found = products.search(storeId, likePattern(q), categoryFilter);
        List<Long> productIds = found.stream().map(Product::getId).toList();
        List<ProductVariant> loaded = productIds.isEmpty() ? List.of() : variants.findByProductIdIn(productIds);
        Map<Long, List<VariantResponse>> variantsByProduct =
                loaded.stream()
                        .filter(v -> !inStockOnly || v.isRequestable())
                        .sorted(SizeComparator.BY_SIZE_THEN_COLOR)
                        .map(VariantResponse::from)
                        .collect(Collectors.groupingBy(VariantResponse::productId));
        return new ProductListResponse(storeId, found.stream()
                .filter(p -> !inStockOnly || variantsByProduct.containsKey(p.getId()))
                .map(p -> ProductResponse.from(p, variantsByProduct.getOrDefault(p.getId(), List.of())))
                .toList());
    }

    private static String likePattern(String q) {
        String escaped = q.strip().toLowerCase(Locale.ROOT)
                .replace("!", "!!").replace("%", "!%").replace("_", "!_");
        return "%" + escaped + "%";
    }

    /** Code scanné ou saisi : la variante exacte d'abord, sinon le produit. */
    @Transactional(readOnly = true)
    public ProductLookupResponse lookup(long storeId, String code) {
        String wanted = code.strip();
        if (wanted.isEmpty()) {
            throw ApiException.validation("Paramètre requis : code.");
        }
        if (!stores.existsById(storeId)) {
            throw ApiException.storeNotFound(storeId);
        }
        Optional<ProductVariant> variant =
                variants.findFirstByProduct_StoreIdAndVariantSkuIgnoreCaseOrderByIdAsc(storeId, wanted);
        Product product = variant.map(ProductVariant::getProduct)
                .or(() -> products.findFirstByStoreIdAndSkuIgnoreCaseOrderByIdAsc(storeId, wanted))
                .orElseThrow(() -> ApiException.productCodeNotFound(wanted));
        List<VariantResponse> all = variants.findByProductIdIn(List.of(product.getId())).stream()
                .sorted(SizeComparator.BY_SIZE_THEN_COLOR)
                .map(VariantResponse::from)
                .toList();
        return new ProductLookupResponse(
                ProductResponse.from(product, all), variant.map(ProductVariant::getId).orElse(null));
    }

    @Transactional(readOnly = true)
    public AlternativesResponse alternatives(long productId, long excludeVariantId) {
        if (!products.existsById(productId)) {
            throw ApiException.productNotFound(productId);
        }
        List<ProductVariant> all = variants.findByProductIdIn(List.of(productId));
        if (all.stream().noneMatch(v -> v.getId() == excludeVariantId)) {
            throw ApiException.variantNotFound(excludeVariantId);
        }
        return new AlternativesResponse(productId, excludeVariantId, all.stream()
                .filter(v -> v.getId() != excludeVariantId && v.isRequestable())
                .sorted(SizeComparator.BY_SIZE_THEN_COLOR)
                .map(VariantResponse::from)
                .toList());
    }

    @Transactional
    public VariantResponse updateStock(long variantId, StockUpdateRequest request) {
        if (request.stockQuantity() == null && request.isAvailable() == null) {
            throw ApiException.validation("Au moins un champ requis : stockQuantity ou isAvailable.");
        }
        ProductVariant variant =
                variants.findByIdForUpdate(variantId).orElseThrow(() -> ApiException.variantNotFound(variantId));
        int stock = request.stockQuantity() != null ? request.stockQuantity() : variant.getStockQuantity();
        // stockQuantity envoyé seul : la disponibilité en découle (§4.4).
        boolean available = request.isAvailable() != null ? request.isAvailable() : stock > 0;
        variant.changeStock(stock, available, clock.instant());

        VariantResponse response = VariantResponse.from(variant);
        events.inventoryUpdated(variant.getProduct().getStoreId(), response);
        return response;
    }
}
