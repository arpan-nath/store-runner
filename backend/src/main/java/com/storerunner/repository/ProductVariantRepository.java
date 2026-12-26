package com.storerunner.repository;

import com.storerunner.domain.ProductVariant;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface ProductVariantRepository extends JpaRepository<ProductVariant, Long> {

    /** SELECT ... FOR UPDATE (§2.1). Ne pas charger la variante auparavant dans la même transaction. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select v from ProductVariant v where v.id = :id")
    Optional<ProductVariant> findByIdForUpdate(long id);

    List<ProductVariant> findByProductIdIn(Collection<Long> productIds);

    List<ProductVariant> findByProduct_StoreIdOrderByIdAsc(long storeId);

    /** variant_sku n'est unique que par produit : à doublon dans le magasin, la plus ancienne l'emporte. */
    Optional<ProductVariant> findFirstByProduct_StoreIdAndVariantSkuIgnoreCaseOrderByIdAsc(
            long storeId, String variantSku);

    @Query("select v from ProductVariant v join fetch v.product where v.id in :ids")
    List<ProductVariant> findWithProductByIdIn(Collection<Long> ids);

    @Query("select v.product.storeId from ProductVariant v where v.id = :id")
    Optional<Long> findStoreId(long id);

    boolean existsByProduct_StoreIdAndVariantSkuIgnoreCaseAndIdNot(long storeId, String variantSku, long excludedId);

    boolean existsByProduct_IdAndSizeIgnoreCaseAndColorIgnoreCaseAndIdNot(
            long productId, String size, String color, long excludedId);

    @Query("select v.product.id from ProductVariant v where v.id = :id")
    Optional<Long> findProductId(long id);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            update ProductVariant v
            set v.stockQuantity = 0, v.available = false, v.updatedAt = :now
            where v.id = :id""")
    int markOutOfStock(long id, Instant now);
}
