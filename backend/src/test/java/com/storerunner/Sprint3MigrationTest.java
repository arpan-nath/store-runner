package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.crypto.bcrypt.BCrypt;

/** V4 : table staff_members, magasin LAV-01 et équipe de démonstration. */
class Sprint3MigrationTest extends IntegrationTest {

    private static final List<String> DEMO_STAFF = List.of(
            "LAV-01 Arpan MANAGER 9999", "LAV-01 Lina ASSOCIATE 1111", "LAV-01 Sam RUNNER 2222",
            "MTL-01 Alex RUNNER 2222", "MTL-01 Arpan MANAGER 9999", "MTL-01 Camille ASSOCIATE 1111");

    private static void assertDemoData(JdbcTemplate db) {
        String lav = " JOIN stores s ON s.id = p.store_id WHERE s.code = 'LAV-01'";
        assertThat(db.queryForList("SELECT name FROM stores WHERE code = 'LAV-01'", String.class))
                .containsExactly("Carrefour Laval");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM products p" + lav, Integer.class)).isEqualTo(2);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM product_variants v JOIN products p ON p.id = v.product_id"
                + lav, Integer.class)).isEqualTo(6);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM products p JOIN stores s ON s.id = p.store_id "
                + "WHERE s.code = 'MTL-01'", Integer.class)).isEqualTo(10);

        List<Map<String, Object>> staff = db.queryForList("SELECT s.code, m.name, m.role, m.pin_hash "
                + "FROM staff_members m JOIN stores s ON s.id = m.store_id "
                + "WHERE s.code IN ('LAV-01', 'MTL-01') AND m.is_active = TRUE ORDER BY s.code, m.name");
        assertThat(staff).hasSize(DEMO_STAFF.size());
        for (int i = 0; i < staff.size(); i++) {
            String[] expected = DEMO_STAFF.get(i).split(" ");
            Map<String, Object> row = staff.get(i);
            assertThat(row).containsEntry("code", expected[0]).containsEntry("name", expected[1])
                    .containsEntry("role", expected[2]);
            assertThat(BCrypt.checkpw(expected[3], (String) row.get("pin_hash"))).as(DEMO_STAFF.get(i)).isTrue();
        }
    }

    @Test
    void demoDataIsSeededByFlyway() {
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM flyway_schema_history WHERE success = TRUE "
                + "AND version IN ('1', '2', '3', '4')", Integer.class)).isEqualTo(4);
        assertDemoData(jdbc);
    }

    private static DriverManagerDataSource emptyDatabase(String name) {
        return new DriverManagerDataSource("jdbc:h2:mem:" + name
                + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1;DEFAULT_NULL_ORDERING=HIGH", "sa", "");
    }

    private static void migrate(DriverManagerDataSource source) {
        Flyway.configure().dataSource(source).locations("classpath:db/migration")
                .baselineOnMigrate(true).baselineVersion("0").load().migrate();
    }

    @Test
    void seedIsIdempotent() {
        DriverManagerDataSource source = emptyDatabase("v4_rejouee");
        migrate(source);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V4__sprint3_staff_and_multistore.sql"))
                .execute(source);
        assertDemoData(new JdbcTemplate(source));
    }

    /** README : base créée avec docs/schema.sql, puis démarrage de l'application (Flyway). */
    @Test
    void documentedSchemaAndMigrationsCanBeCombined() throws Exception {
        String schema = Files.readString(Path.of("../docs/schema.sql"))
                .replaceFirst("(?s)CREATE DATABASE.*?;", "").replaceFirst("USE store_runner;", "");
        ResourceDatabasePopulator script = new ResourceDatabasePopulator(new ByteArrayResource(schema.getBytes(StandardCharsets.UTF_8)));
        script.setSqlScriptEncoding("UTF-8");
        DriverManagerDataSource source = emptyDatabase("schema_documente");

        script.execute(source);
        script.execute(source);
        migrate(source);
        script.execute(source);

        assertDemoData(new JdbcTemplate(source));
    }
}
