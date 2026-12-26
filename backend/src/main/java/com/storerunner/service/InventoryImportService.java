package com.storerunner.service;

import com.storerunner.domain.Product;
import com.storerunner.domain.ProductVariant;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.repository.ProductRepository;
import com.storerunner.repository.ProductVariantRepository;
import com.storerunner.web.dto.ImportMode;
import com.storerunner.web.dto.InventoryImportRequest;
import com.storerunner.web.dto.InventoryImportRequest.Item;
import com.storerunner.web.dto.InventoryImportResponse;
import com.storerunner.web.dto.InventoryImportResponse.RowError;
import com.storerunner.web.dto.VariantResponse;
import java.text.Normalizer;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/**
 * Import d'inventaire (§4.21), sous le verrou du magasin. Toutes les lignes sont d'abord évaluées en
 * mémoire ; la base n'est modifiée que si aucune n'est en erreur et que ce n'est pas un essai (dryRun).
 */
@Service
public class InventoryImportService {

    private static final String VALIDATION_ERROR = "VALIDATION_ERROR";
    private static final String DUPLICATE_VARIANT_SKU = "DUPLICATE_VARIANT_SKU";
    private static final String VARIANT_CONFLICT = "VARIANT_CONFLICT";

    private static final String DEFAULT_BRAND = "Générique";
    private static final String DEFAULT_CATEGORY = "Général";

    private static final Pattern ACCENTS = Pattern.compile("\\p{M}+");

    private final CatalogAdminService catalog;
    private final ProductRepository products;
    private final ProductVariantRepository variants;
    private final StoreEventPublisher events;
    private final Clock clock;

    public InventoryImportService(CatalogAdminService catalog, ProductRepository products,
            ProductVariantRepository variants, StoreEventPublisher events, Clock clock) {
        this.catalog = catalog;
        this.products = products;
        this.variants = variants;
        this.events = events;
        this.clock = clock;
    }

    public InventoryImportResponse importInventory(long storeId, InventoryImportRequest request) {
        return catalog.underStoreLock(storeId, () -> {
            Plan plan = new Plan(storeId, request.mode(), clock.instant());
            request.items().forEach(item -> plan.add(item == null ? Item.EMPTY : item));
            boolean applied = !request.dryRun() && plan.errors.isEmpty();
            if (applied) {
                apply(storeId, plan);
            }
            return new InventoryImportResponse(applied, request.dryRun(), request.mode(), plan.rows,
                    plan.newProducts.size(), plan.variantsCreated, plan.changes.size() - plan.variantsCreated,
                    plan.skipped, plan.errors);
        });
    }

    private void apply(long storeId, Plan plan) {
        products.saveAll(plan.newProducts);
        List<ProductVariant> written = plan.changes.stream().map(change -> {
            Item item = change.item();
            ProductVariant variant = change.variant();
            if (variant.getId() != null) {
                if (item.locationCode() != null) {
                    variant.describe(variant.getVariantSku(), variant.getSize(), variant.getColor(),
                            item.locationCode());
                }
                variant.changeStock(item.stockQuantity(), item.stockQuantity() > 0, plan.now);
            }
            return variant;
        }).toList();
        variants.saveAllAndFlush(written);
        written.forEach(variant -> events.inventoryUpdated(storeId, VariantResponse.from(variant)));
    }

    /** Variante à écrire : nouvelle si elle n'a pas encore d'identifiant. */
    private record Change(ProductVariant variant, Item item) {}

    private record SizeAndColor(String size, String color) {
        static SizeAndColor of(String size, String color) {
            return new SizeAndColor(fold(size), fold(color));
        }
    }

    /**
     * Évalue les lignes dans l'ordre, sans rien écrire. Le catalogue du magasin est chargé une fois :
     * une recherche par ligne tiendrait le verrou du magasin, donc la création de tickets, bien plus longtemps.
     */
    private final class Plan {

        private final long storeId;
        private final ImportMode mode;
        private final Instant now;

        private final Map<String, ProductVariant> existingVariants = new HashMap<>();
        /** Produits en base, puis produits créés par les lignes précédentes. */
        private final Map<String, Product> productsBySku = new HashMap<>();
        private final Map<Product, Set<SizeAndColor>> sizesAndColors = new HashMap<>();
        private final Set<String> seenVariantSkus = new HashSet<>();

        private final List<Product> newProducts = new ArrayList<>();
        private final List<Change> changes = new ArrayList<>();
        private final List<RowError> errors = new ArrayList<>();
        private int rows;
        private int variantsCreated;
        private int skipped;

        Plan(long storeId, ImportMode mode, Instant now) {
            this.storeId = storeId;
            this.mode = mode;
            this.now = now;
            products.findByStoreIdOrderByIdAsc(storeId).forEach(p -> productsBySku.putIfAbsent(fold(p.getSku()), p));
            // À doublon dans le magasin, la plus ancienne l'emporte (§4.12).
            for (ProductVariant v : variants.findByProduct_StoreIdOrderByIdAsc(storeId)) {
                existingVariants.putIfAbsent(fold(v.getVariantSku()), v);
                sizesAndColorsOf(v.getProduct()).add(SizeAndColor.of(v.getSize(), v.getColor()));
            }
        }

        void add(Item item) {
            rows++;
            String key = item.variantSku() == null ? null : fold(item.variantSku());
            ProductVariant existing = existingVariants.get(key);
            boolean creates = existing == null && mode == ImportMode.UPSERT;

            List<String> problems = problems(item, creates);
            if (!problems.isEmpty()) {
                reject(item, VALIDATION_ERROR, String.join(" ; ", problems));
            }
            boolean duplicate = key != null && !seenVariantSkus.add(key);
            if (duplicate) {
                reject(item, DUPLICATE_VARIANT_SKU, "Ce variantSku figure déjà sur une ligne précédente.");
            }
            if (!problems.isEmpty() || duplicate) {
                return;
            }

            if (existing != null) {
                changes.add(new Change(existing, item));
            } else if (creates) {
                create(item);
            } else {
                skipped++;
            }
        }

        private void create(Item item) {
            Product product = productsBySku.computeIfAbsent(fold(item.sku()), sku -> {
                Product created = new Product(storeId, item.sku(), item.name(),
                        item.brand() == null ? DEFAULT_BRAND : item.brand(),
                        item.category() == null ? DEFAULT_CATEGORY : item.category(), item.imageUrl(), now);
                newProducts.add(created);
                return created;
            });
            if (!sizesAndColorsOf(product).add(SizeAndColor.of(item.size(), item.color()))) {
                reject(item, VARIANT_CONFLICT, "Ce produit a déjà une variante avec cette taille et cette couleur.");
                return;
            }
            changes.add(new Change(new ProductVariant(product, item.variantSku(), item.size(), item.color(),
                    item.locationCode(), item.stockQuantity(), item.stockQuantity() > 0, now), item));
            variantsCreated++;
        }

        private Set<SizeAndColor> sizesAndColorsOf(Product product) {
            return sizesAndColors.computeIfAbsent(product, p -> new HashSet<>());
        }

        private void reject(Item item, String code, String message) {
            errors.add(new RowError(rows, item.variantSku(), code, message));
        }
    }

    // --- validation d'une ligne ---

    private static List<String> problems(Item item, boolean creates) {
        List<String> problems = new ArrayList<>();
        checkRequired(problems, "variantSku", item.variantSku(), 80);
        if (item.stockQuantity() == null) {
            problems.add("stockQuantity : requis");
        } else if (item.stockQuantity() < 0) {
            problems.add("stockQuantity : doit être supérieur ou égal à 0");
        }
        if (creates) {
            checkRequired(problems, "sku", item.sku(), 64);
            checkRequired(problems, "name", item.name(), 180);
            checkRequired(problems, "size", item.size(), 32);
            checkRequired(problems, "color", item.color(), 64);
        }
        checkLength(problems, "brand", item.brand(), 120);
        checkLength(problems, "category", item.category(), 80);
        checkLength(problems, "locationCode", item.locationCode(), 32);
        checkLength(problems, "imageUrl", item.imageUrl(), 512);
        return problems;
    }

    private static void checkRequired(List<String> problems, String field, String value, int max) {
        if (value == null) {
            problems.add(field + " : requis");
        }
        checkLength(problems, field, value, max);
    }

    private static void checkLength(List<String> problems, String field, String value, int max) {
        if (value != null && value.length() > max) {
            problems.add(field + " : " + max + " caractères maximum");
        }
    }

    /**
     * Clé de comparaison proche de utf8mb4_unicode_ci : sans casse ni accents. Les rares égalités restantes
     * (« ß » = « ss ») sont détectées par les contraintes d'unicité, qui annulent tout l'import.
     */
    private static String fold(String value) {
        return ACCENTS.matcher(Normalizer.normalize(value, Normalizer.Form.NFD)).replaceAll("")
                .toLowerCase(Locale.ROOT);
    }
}
