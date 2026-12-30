package com.storerunner.support;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.JwtService;
import com.storerunner.domain.StaffRole;
import com.storerunner.domain.TicketStatus;
import com.storerunner.realtime.StoreEventPublisher;
import com.storerunner.service.TicketNumberAllocator;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.DefaultMockMvcBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Contexte unique partagé par tous les tests d'intégration. Aucun test n'est transactionnel :
 * les commits (et donc les événements post-commit) sont réels. L'isolation vient de magasins
 * créés à neuf pour chaque test.
 *
 * <p>{@link #mvc} envoie par défaut le JWT d'un MANAGER du magasin du test ; {@link #as} le remplace
 * pour une requête, {@link #anonymous} n'en envoie aucun.
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import({EventRecorder.class, StompProbe.class})
public abstract class IntegrationTest {

    /** Nom porté par le jeton par défaut : distinct des noms envoyés dans les corps de requête. */
    protected static final String MANAGER_NAME = "Morgan";

    // Coût 4 : seul le coût change par rapport aux vrais hashes, les tests restent rapides.
    private static final BCryptPasswordEncoder FAST_BCRYPT = new BCryptPasswordEncoder(4);
    private static final String UNUSED_PIN_HASH = FAST_BCRYPT.encode("987654");

    @Autowired protected MockMvc anonymous;
    protected MockMvc mvc;
    @Autowired private DefaultMockMvcBuilder mvcBuilder;
    @Autowired protected JwtService jwt;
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
        mvc = mvcBuilder.defaultRequest(get("/").header(
                HttpHeaders.AUTHORIZATION, "Bearer " + token(storeId, StaffRole.MANAGER, MANAGER_NAME))).build();
        events.clear();
    }

    // --- authentification ---

    /** JWT valide d'un nouveau membre actif du magasin. */
    protected String token(long store, StaffRole role, String name) {
        long staffId = insertStaff(store, name, role, UNUSED_PIN_HASH, true);
        return jwt.issue(new AuthenticatedStaff(staffId, store, codeOf(store), name, role)).token();
    }

    protected String token(long store, StaffRole role) {
        return token(store, role, role.name().toLowerCase(Locale.ROOT) + "-" + unique().substring(0, 8));
    }

    protected static RequestPostProcessor as(String token) {
        return request -> {
            request.removeHeader(HttpHeaders.AUTHORIZATION);
            request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + token);
            return request;
        };
    }

    protected long newStaff(long store, String name, StaffRole role, String pin, boolean active) {
        return insertStaff(store, name, role, FAST_BCRYPT.encode(pin), active);
    }

    private long insertStaff(long store, String name, StaffRole role, String pinHash, boolean active) {
        jdbc.update("INSERT INTO staff_members (store_id, name, role, pin_hash, is_active) VALUES (?, ?, ?, ?, ?)",
                store, name, role.name(), pinHash, active);
        return id("SELECT id FROM staff_members WHERE store_id = ? AND name = ?", store, name);
    }

    protected String codeOf(long store) {
        return jdbc.queryForObject("SELECT code FROM stores WHERE id = ?", String.class, store);
    }

    public record Reply(int status, JsonNode body) {
        public String code() {
            return body.path("code").asText();
        }
    }

    protected Reply postJson(String path, String json) throws Exception {
        return postJson(path, json, request -> request);
    }

    protected Reply postJson(String path, String json, RequestPostProcessor auth) throws Exception {
        var request = post("/api/v1" + path).with(auth);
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
        return createTicket(store, variant, request -> request);
    }

    protected Reply createTicket(long store, long variant, RequestPostProcessor auth) throws Exception {
        return postJson("/tickets", """
                {"storeId":%d,"requestedVariantId":%d,"associateName":"Camille","zoneLabel":"Femme"}"""
                .formatted(store, variant), auth);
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
        String code = unique().toUpperCase(Locale.ROOT);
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

    protected static String unique() {
        return UUID.randomUUID().toString().replace("-", "");
    }
}
