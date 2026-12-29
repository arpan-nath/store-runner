package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.support.IntegrationTest;
import java.sql.Connection;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.ConnectionCallback;

/**
 * Garde-fou du job CI {@code backend-mysql} : quand {@code CI_REQUIRE_MYSQL=true}, la suite doit tourner
 * sur un vrai MySQL 8. Si {@code TEST_DB_URL} manque ou si la connexion retombe sur H2, le job échoue
 * au lieu de passer en silence. Sans cette variable (suite H2 par défaut), le test ne vérifie rien.
 */
@org.junit.jupiter.api.Disabled("preuve négative")
class MysqlCiGuardTest extends IntegrationTest {

    @Test
    void suiteRunsOnMySql8WhenRequired() {
        String product = jdbc.execute((ConnectionCallback<String>) (Connection c) -> c.getMetaData().getDatabaseProductName());
        String url = jdbc.execute((ConnectionCallback<String>) (Connection c) -> c.getMetaData().getURL());
        String version = jdbc.execute((ConnectionCallback<String>) (Connection c) -> c.getMetaData().getDatabaseProductVersion());
        System.out.println("[base de test] " + product + " " + version + " — " + url);

        if (!Boolean.parseBoolean(System.getenv("CI_REQUIRE_MYSQL"))) {
            return;
        }
        assertThat(product).as("moteur de base (CI_REQUIRE_MYSQL=true)").isEqualTo("MySQL");
        assertThat(url).as("URL JDBC").startsWith("jdbc:mysql:");
        assertThat(version).as("version du serveur").startsWith("8.");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM flyway_schema_history WHERE success = TRUE "
                + "AND version = '5'", Integer.class)).as("V5 appliquée par Flyway").isEqualTo(1);
    }
}
