package com.storerunner.service;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.StoreAccess;
import com.storerunner.domain.Product;
import com.storerunner.domain.ProductVariant;
import com.storerunner.domain.SizeComparator;
import com.storerunner.error.ApiException;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.repository.ProductRepository;
import com.storerunner.repository.ProductVariantRepository;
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

    private final StoreAccess access;
    private final ProductRepository products;
    private final ProductVariantRepository variants;
    private final StoreEventPublisher events;
    private final Clock clock;

    public CatalogService(StoreAccess access, ProductRepository products, ProductVariantRepository variants,
            StoreEventPublisher events, Clock clock) {
        this.access = access;
        this.products = products;
        this.variants = variants;
        this.events = events;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ProductListResponse search(
            AuthenticatedStaff staff, long storeId, String q, String category, boolean inStockOnly) {
        access.requireStore(staff, storeId);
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
    public ProductLookupResponse lookup(AuthenticatedStaff staff, long storeId, String code) {
        String wanted = code.strip();
        if (wanted.isEmpty()) {
            throw ApiException.validation("Paramètre requis : code.");
        }
        access.requireStore(staff, storeId);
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
    public AlternativesResponse alternatives(AuthenticatedStaff staff, long productId, long excludeVariantId) {
        Product product = products.findById(productId).orElseThrow(() -> ApiException.productNotFound(productId));
        access.requireOwned(staff, product.getStoreId());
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
    public VariantResponse updateStock(AuthenticatedStaff staff, long variantId, StockUpdateRequest request) {
        if (request.stockQuantity() == null && request.isAvailable() == null) {
            throw ApiException.validation("Au moins un champ requis : stockQuantity ou isAvailable.");
        }
        // Projection : la variante ne doit pas être chargée avant son verrouillage.
        access.requireOwned(staff,
                variants.findStoreId(variantId).orElseThrow(() -> ApiException.variantNotFound(variantId)));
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
