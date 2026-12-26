package com.storerunner.service;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.StoreAccess;
import com.storerunner.domain.Product;
import com.storerunner.domain.ProductVariant;
import com.storerunner.domain.SizeComparator;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.repository.ProductRepository;
import com.storerunner.repository.ProductVariantRepository;
import com.storerunner.repository.StoreRepository;
import com.storerunner.repository.UniqueConstraints;
import com.storerunner.web.dto.CreateProductRequest;
import com.storerunner.web.dto.CreateVariantRequest;
import com.storerunner.web.dto.ProductResponse;
import com.storerunner.web.dto.UpdateProductRequest;
import com.storerunner.web.dto.UpdateVariantRequest;
import com.storerunner.web.dto.VariantResponse;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Supplier;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Administration du catalogue (§4.21). Chaque écriture prend le verrou du magasin, puis celui de la
 * variante : même ordre que {@link TicketService}.
 *
 * <p>Le schéma n'impose l'unicité de {@code variant_sku} que par produit. Ici elle est exigée dans tout le
 * magasin, sans tenir compte de la casse, pour qu'un code scanné désigne une seule variante (§4.12).
 */
@Service
public class CatalogAdminService {

    /** Aucune ligne n'a cet identifiant : rien n'est exclu du contrôle d'unicité. */
    private static final long NONE = 0;

    private final StoreAccess access;
    private final StoreRepository stores;
    private final ProductRepository products;
    private final ProductVariantRepository variants;
    private final StoreEventPublisher events;
    private final Clock clock;
    private final TransactionTemplate transaction;

    public CatalogAdminService(StoreAccess access, StoreRepository stores, ProductRepository products,
            ProductVariantRepository variants, StoreEventPublisher events, Clock clock,
            PlatformTransactionManager transactionManager) {
        this.access = access;
        this.stores = stores;
        this.products = products;
        this.variants = variants;
        this.events = events;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    // --- produits ---

    public ProductResponse createProduct(long storeId, CreateProductRequest request) {
        requireDistinct(request.variants());
        return underStoreLock(storeId, () -> {
            requireSkuAvailable(storeId, request.sku(), NONE);
            request.variants().forEach(v -> requireVariantSkuAvailable(storeId, v.variantSku(), NONE));
            Instant now = clock.instant();
            Product product = products.saveAndFlush(new Product(storeId, request.sku(), request.name(),
                    request.brand(), request.category(), request.imageUrl(), now));
            return toResponse(product, variants.saveAllAndFlush(
                    request.variants().stream().map(v -> newVariant(product, v, now)).toList()));
        });
    }

    public ProductResponse updateProduct(AuthenticatedStaff manager, long productId, UpdateProductRequest request) {
        if (request.isEmpty()) {
            throw ApiException.validation("Au moins un champ requis : sku, name, brand, category ou imageUrl.");
        }
        return underStoreLock(manager.storeId(), () -> {
            Product product = loadOwned(manager, productId);
            if (request.sku() != null) {
                requireSkuAvailable(manager.storeId(), request.sku(), productId);
            }
            product.update(
                    or(request.sku(), product.getSku()),
                    or(request.name(), product.getName()),
                    or(request.brand(), product.getBrand()),
                    or(request.category(), product.getCategory()),
                    orCleared(request.imageUrl(), product.getImageUrl()));
            products.flush();
            return toResponse(product, variants.findByProductIdIn(List.of(productId)));
        });
    }

    private Product loadOwned(AuthenticatedStaff manager, long productId) {
        Product product = products.findById(productId).orElseThrow(() -> ApiException.productNotFound(productId));
        access.requireOwned(manager, product.getStoreId());
        return product;
    }

    private static ProductResponse toResponse(Product product, Collection<ProductVariant> variants) {
        return ProductResponse.from(product, variants.stream()
                .sorted(SizeComparator.BY_SIZE_THEN_COLOR)
                .map(VariantResponse::from)
                .toList());
    }

    // --- variantes ---

    public VariantResponse createVariant(AuthenticatedStaff manager, long productId, CreateVariantRequest request) {
        long storeId = manager.storeId();
        return underStoreLock(storeId, () -> {
            Product product = loadOwned(manager, productId);
            requireVariantSkuAvailable(storeId, request.variantSku(), NONE);
            requireSizeAndColorAvailable(productId, request.size(), request.color(), NONE);
            return publish(storeId, variants.saveAndFlush(newVariant(product, request, clock.instant())));
        });
    }

    public VariantResponse updateVariant(AuthenticatedStaff manager, long variantId, UpdateVariantRequest request) {
        if (request.isEmpty()) {
            throw ApiException.validation("Au moins un champ requis : variantSku, size, color, stockQuantity, "
                    + "isAvailable ou locationCode.");
        }
        long storeId = manager.storeId();
        return underStoreLock(storeId, () -> {
            access.requireOwned(manager,
                    variants.findStoreId(variantId).orElseThrow(() -> ApiException.variantNotFound(variantId)));
            ProductVariant variant = variants.findByIdForUpdate(variantId)
                    .orElseThrow(() -> ApiException.variantNotFound(variantId));
            String size = or(request.size(), variant.getSize());
            String color = or(request.color(), variant.getColor());
            if (request.variantSku() != null) {
                requireVariantSkuAvailable(storeId, request.variantSku(), variantId);
            }
            requireSizeAndColorAvailable(variant.getProduct().getId(), size, color, variantId);

            variant.describe(or(request.variantSku(), variant.getVariantSku()), size, color,
                    orCleared(request.locationCode(), variant.getLocationCode()));
            int stock = or(request.stockQuantity(), variant.getStockQuantity());
            // stockQuantity envoyé seul : la disponibilité en découle (§4.4).
            boolean derived = request.stockQuantity() == null ? variant.isAvailable() : stock > 0;
            variant.changeStock(stock, or(request.isAvailable(), derived), clock.instant());
            variants.flush();
            return publish(storeId, variant);
        });
    }

    private static ProductVariant newVariant(Product product, CreateVariantRequest request, Instant now) {
        return new ProductVariant(product, request.variantSku(), request.size(), request.color(),
                request.locationCode(), request.stockQuantity(),
                or(request.isAvailable(), request.stockQuantity() > 0), now);
    }

    private VariantResponse publish(long storeId, ProductVariant variant) {
        VariantResponse response = VariantResponse.from(variant);
        events.inventoryUpdated(storeId, response);
        return response;
    }

    // --- unicité ---

    /** Transaction sous le verrou du magasin ; une contrainte d'unicité violée devient un {@code 409}. */
    <T> T underStoreLock(long storeId, Supplier<T> change) {
        try {
            return transaction.execute(status -> {
                stores.findByIdForUpdate(storeId).orElseThrow(() -> ApiException.storeNotFound(storeId));
                return change.get();
            });
        } catch (DataIntegrityViolationException e) {
            if (UniqueConstraints.isViolated(e, "uk_products_store_sku")) {
                throw skuExists();
            }
            throw UniqueConstraints.isViolated(e, "uk_variants_product_") ? variantConflict() : e;
        }
    }

    private void requireSkuAvailable(long storeId, String sku, long excludedId) {
        if (products.existsByStoreIdAndSkuIgnoreCaseAndIdNot(storeId, sku, excludedId)) {
            throw skuExists();
        }
    }

    private void requireVariantSkuAvailable(long storeId, String variantSku, long excludedId) {
        if (variants.existsByProduct_StoreIdAndVariantSkuIgnoreCaseAndIdNot(storeId, variantSku, excludedId)) {
            throw variantConflict();
        }
    }

    private void requireSizeAndColorAvailable(long productId, String size, String color, long excludedId) {
        if (variants.existsByProduct_IdAndSizeIgnoreCaseAndColorIgnoreCaseAndIdNot(
                productId, size, color, excludedId)) {
            throw variantConflict();
        }
    }

    /** Doublons à l'intérieur de la requête de création. */
    private static void requireDistinct(List<CreateVariantRequest> requested) {
        Set<String> skus = new HashSet<>();
        Set<List<String>> sizesAndColors = new HashSet<>();
        for (CreateVariantRequest v : requested) {
            if (!skus.add(fold(v.variantSku())) || !sizesAndColors.add(List.of(fold(v.size()), fold(v.color())))) {
                throw variantConflict();
            }
        }
    }

    private static String fold(String value) {
        return value.toLowerCase(Locale.ROOT);
    }

    private static ApiException skuExists() {
        return new ApiException(ErrorCode.PRODUCT_SKU_EXISTS, "Ce SKU produit existe déjà dans le magasin.");
    }

    private static ApiException variantConflict() {
        return new ApiException(ErrorCode.VARIANT_CONFLICT,
                "Une variante a déjà ce SKU dans le magasin, ou cette taille et cette couleur pour ce produit.");
    }

    // --- mises à jour partielles ---

    private static <T> T or(T provided, T current) {
        return provided == null ? current : provided;
    }

    /** Champ facultatif : une chaîne vide l'efface. */
    private static String orCleared(String provided, String current) {
        return provided != null && provided.isEmpty() ? null : or(provided, current);
    }
}
