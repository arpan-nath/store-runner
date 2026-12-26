package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.support.IntegrationTest;
import org.junit.jupiter.api.Test;

/** V1 et V2 réellement exécutées par Flyway. */
class SeedCatalogTest extends IntegrationTest {

    @Test
    void demoCatalogIsSeeded() {
        assertThat(count("flyway_schema_history WHERE success = TRUE AND version IN ('1', '2')")).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT name FROM stores WHERE id = 1 AND code = 'MTL-01'", String.class))
                .isEqualTo("Carrefour Laval — Boutique Démo");
        assertThat(count("products WHERE store_id = 1")).isBetween(8, 20);
        String demo = "product_variants v JOIN products p ON p.id = v.product_id WHERE p.store_id = 1 AND ";
        assertThat(count(demo + "v.stock_quantity = 0 AND v.is_available = FALSE")).isGreaterThanOrEqualTo(3);
        assertThat(count(demo + "v.stock_quantity > 0 AND v.is_available = FALSE")).isGreaterThanOrEqualTo(1);
    }

    private int count(String from) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM " + from, Integer.class);
    }
}
