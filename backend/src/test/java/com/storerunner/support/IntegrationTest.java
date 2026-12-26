package com.storerunner.support;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.storerunner.domain.TicketStatus;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.service.TicketNumberAllocator;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Contexte unique partagé par tous les tests d'intégration. Aucun test n'est transactionnel :
 * les commits (et donc les événements post-commit) sont réels. L'isolation vient de magasins
 * créés à neuf pour chaque test.
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(EventRecorder.class)
public abstract class IntegrationTest {

    @Autowired protected MockMvc mvc;
    @Autowired protected ObjectMapper mapper;
    @Autowired protected JdbcTemplate jdbc;
    @Autowired protected EventRecorder events;
    @Autowired private PlatformTransactionManager transactionManager;

    @MockitoSpyBean protected StoreEventPublisher publisher;
    @MockitoSpyBean protected TicketNumberAllocator numberAllocator;

    protected TransactionTemplate tx;
    protected long storeId;
    protected long productId;
    /** Variante demandée, en stock (2). */
    protected long requested;
    /** Autre pointure du même produit, en stock (3). */
    protected long alternative;

    @BeforeEach
    void setUpStore() {
        tx = new TransactionTemplate(transactionManager);
        storeId = newStore();
        productId = newProduct(storeId, "Air Max 90", "Nike", "chaussures");
        requested = newVariant(productId, "8", "Noir", 2, true);
        alternative = newVariant(productId, "8.5", "Noir", 3, true);
        events.clear();
    }

    public record Reply(int status, JsonNode body) {
        public String code() {
            return body.path("code").asText();
        }
    }

    protected Reply postJson(String path, String json) throws Exception {
        var request = post("/api/v1" + path);
        if (json != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(json);
        }
        MockHttpServletResponse response = mvc.perform(request).andReturn().getResponse();
        return new Reply(response.getStatus(), mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8)));
    }

    protected Reply action(long ticketId, String action, String json) throws Exception {
        return postJson("/tickets/" + ticketId + "/" + action, json);
    }

    protected Reply createTicket(long store, long variant) throws Exception {
        return postJson("/tickets", """
                {"storeId":%d,"requestedVariantId":%d,"associateName":"Camille","zoneLabel":"Femme"}"""
                .formatted(store, variant));
    }

    protected static String runner(String name) {
        return "{\"runnerName\":\"" + name + "\"}";
    }

    protected static String propose(long variantId) {
        return "{\"runnerName\":\"Alex\",\"alternativeVariantId\":" + variantId + "}";
    }

    protected static String accepted(boolean value) {
        return "{\"accepted\":" + value + "}";
    }

    protected long newStore() {
        String code = unique();
        jdbc.update("INSERT INTO stores (code, name) VALUES (?, 'Magasin test')", code);
        return id("SELECT id FROM stores WHERE code = ?", code);
    }

    protected long newProduct(long store, String name, String brand, String category) {
        String sku = unique();
        jdbc.update("INSERT INTO products (store_id, sku, name, brand, category) VALUES (?, ?, ?, ?, ?)",
                store, sku, name, brand, category);
        return id("SELECT id FROM products WHERE sku = ?", sku);
    }

    protected long newVariant(long product, String size, String color, int stock, boolean available) {
        String sku = unique();
        jdbc.update("""
                INSERT INTO product_variants
                  (product_id, variant_sku, size, color, stock_quantity, is_available, location_code)
                VALUES (?, ?, ?, ?, ?, ?, 'A-12')""", product, sku, size, color, stock, available);
        return id("SELECT id FROM product_variants WHERE variant_sku = ?", sku);
    }

    /** Insère un ticket directement dans l'état voulu, sans passer par l'API. */
    protected long ticketIn(TicketStatus status) {
        boolean hasAlternative = status.name().startsWith("ALTERNATIVE_");
        Integer number = jdbc.queryForObject(
                "SELECT COALESCE(MAX(ticket_number), 0) + 1 FROM tickets WHERE store_id = ?", Integer.class, storeId);
        jdbc.update("""
                INSERT INTO tickets
                  (store_id, ticket_number, requested_variant_id, alternative_variant_id,
                   associate_name, zone_label, status)
                VALUES (?, ?, ?, ?, 'Camille', 'Femme', ?)""",
                storeId, number, requested, hasAlternative ? alternative : null, status.name());
        return id("SELECT id FROM tickets WHERE store_id = ? AND ticket_number = ?", storeId, number);
    }

    protected String statusOf(long ticketId) {
        return jdbc.queryForObject("SELECT status FROM tickets WHERE id = ?", String.class, ticketId);
    }

    protected int stockOf(long variantId) {
        return jdbc.queryForObject("SELECT stock_quantity FROM product_variants WHERE id = ?", Integer.class, variantId);
    }

    protected boolean availableOf(long variantId) {
        return jdbc.queryForObject("SELECT is_available FROM product_variants WHERE id = ?", Boolean.class, variantId);
    }

    protected void setStock(long variantId, int stock, boolean available) {
        jdbc.update("UPDATE product_variants SET stock_quantity = ?, is_available = ? WHERE id = ?",
                stock, available, variantId);
    }

    protected int ticketCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM tickets WHERE store_id = ?", Integer.class, storeId);
    }

    private long id(String sql, Object... args) {
        return jdbc.queryForObject(sql, Long.class, args);
    }

    private static String unique() {
        return UUID.randomUUID().toString().replace("-", "");
    }
}
