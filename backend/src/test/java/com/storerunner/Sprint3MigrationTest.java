package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.storerunner.support.IntegrationTest;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.crypto.bcrypt.BCrypt;

/** V4 : table staff_members, magasin LAV-01 et équipe de démonstration. V5 : tickets.client_request_id. */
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
                + "AND version IN ('1', '2', '3', '4', '5')", Integer.class)).isEqualTo(5);
        assertDemoData(jdbc);
    }

    /** Colonnes, dans l'ordre, de la contrainte unique d'idempotence. */
    private static List<String> clientRequestKeyColumns(JdbcTemplate db) {
        return db.queryForList("SELECT k.column_name FROM information_schema.table_constraints c "
                + "JOIN information_schema.key_column_usage k ON k.constraint_schema = c.constraint_schema "
                + "AND k.constraint_name = c.constraint_name AND k.table_name = c.table_name "
                + "WHERE c.constraint_type = 'UNIQUE' AND LOWER(c.table_name) = 'tickets' "
                + "AND LOWER(c.constraint_name) = 'uk_tickets_store_client_request' "
                + (isMySql(db) ? "AND c.table_schema = DATABASE() " : "")
                + "ORDER BY k.ordinal_position", String.class);
    }

    private static boolean isMySql(JdbcTemplate db) {
        return "MySQL".equals(db.execute((ConnectionCallback<String>) c -> c.getMetaData().getDatabaseProductName()));
    }

    private static void assertClientRequestKey(JdbcTemplate db) {
        assertThat(clientRequestKeyColumns(db)).containsExactly("store_id", "client_request_id");
    }

    @Test
    void clientRequestIdIsUniquePerStore() {
        assertClientRequestKey(jdbc);
        String insert = "INSERT INTO tickets (store_id, ticket_number, requested_variant_id, associate_name, "
                + "zone_label, client_request_id) VALUES (?, ?, ?, 'Camille', 'Femme', ?)";
        jdbc.update(insert, storeId, 1, requested, null);
        jdbc.update(insert, storeId, 2, requested, null);
        jdbc.update(insert, storeId, 3, requested, "cle");
        jdbc.update(insert, newStore(), 1, requested, "cle");

        assertThatThrownBy(() -> jdbc.update(insert, storeId, 4, requested, "cle"))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("uk_tickets_store_client_request");
    }

    /** Mise à niveau d'une base en service : les tickets d'avant V5 sont conservés, sans clé. */
    @Test
    void v5KeepsExistingTickets() {
        DriverManagerDataSource source = emptyDatabase("avant_v5");
        flyway(source).target("4").load().migrate();
        JdbcTemplate db = new JdbcTemplate(source);
        assertThat(clientRequestKeyColumns(db)).isEmpty();
        db.update("INSERT INTO tickets (store_id, ticket_number, requested_variant_id, associate_name, zone_label) "
                + "SELECT p.store_id, 1, MIN(v.id), 'Camille', 'Femme' FROM product_variants v "
                + "JOIN products p ON p.id = v.product_id JOIN stores s ON s.id = p.store_id "
                + "WHERE s.code = 'MTL-01' GROUP BY p.store_id");

        migrate(source);

        assertClientRequestKey(db);
        assertThat(db.queryForList("SELECT client_request_id FROM tickets", String.class)).containsOnlyNulls().hasSize(1);
    }

    /**
     * Base jetable vide, sur le même moteur que la suite : H2 en mémoire par défaut, ou une base neuve
     * sur le serveur MySQL de {@code TEST_DB_URL} (job CI {@code backend-mysql}). Ainsi la branche MySQL
     * de V5 (commentaires conditionnels MySQL) est aussi exécutée par la mise à niveau V4 → V5 et par docs/schema.sql.
     */
    private DriverManagerDataSource emptyDatabase(String name) {
        if (!isMySql(jdbc)) {
            return new DriverManagerDataSource("jdbc:h2:mem:" + name
                    + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1;DEFAULT_NULL_ORDERING=HIGH", "sa", "");
        }
        HikariDataSource suite = unwrapHikari();
        String url = suite.getJdbcUrl();
        String scratch = "sr_mig_" + name + "_" + UUID.randomUUID().toString().substring(0, 8);
        jdbc.execute("CREATE DATABASE `" + scratch + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        scratchDatabases.add(scratch);
        return new DriverManagerDataSource(url.replaceFirst("^(jdbc:mysql://[^/]+/)[^?]*", "$1" + scratch),
                suite.getUsername(), suite.getPassword());
    }

    private HikariDataSource unwrapHikari() {
        try {
            return jdbc.getDataSource().unwrap(HikariDataSource.class);
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException("Source de données Hikari attendue", e);
        }
    }

    private final List<String> scratchDatabases = new ArrayList<>();

    @AfterEach
    void dropScratchDatabases() {
        scratchDatabases.forEach(db -> jdbc.execute("DROP DATABASE IF EXISTS `" + db + "`"));
        scratchDatabases.clear();
    }

    private static FluentConfiguration flyway(DriverManagerDataSource source) {
        return Flyway.configure().dataSource(source).locations("classpath:db/migration")
                .baselineOnMigrate(true).baselineVersion("0");
    }

    private static void migrate(DriverManagerDataSource source) {
        flyway(source).load().migrate();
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
        assertClientRequestKey(new JdbcTemplate(source));
    }
}
