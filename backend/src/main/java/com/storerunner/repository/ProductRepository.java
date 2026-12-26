package com.storerunner.repository;

import com.storerunner.domain.Product;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ProductRepository extends JpaRepository<Product, Long> {

    /** {@code pattern} : motif LIKE en minuscules, jokers utilisateur échappés par '!'. */
    @Query("""
            select p from Product p
            where p.storeId = :storeId
              and (:category is null or p.category = :category)
              and (lower(p.name) like :pattern escape '!'
                or lower(p.sku) like :pattern escape '!'
                or lower(p.brand) like :pattern escape '!')
            order by p.name, p.id""")
    List<Product> search(long storeId, String pattern, String category);

    List<Product> findByStoreIdOrderByIdAsc(long storeId);

    boolean existsByStoreIdAndSkuIgnoreCaseAndIdNot(long storeId, String sku, long excludedId);

    Optional<Product> findFirstByStoreIdAndSkuIgnoreCaseOrderByIdAsc(long storeId, String sku);
}
