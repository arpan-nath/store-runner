package com.storerunner;

import static com.storerunner.domain.StaffRole.ASSOCIATE;
import static com.storerunner.domain.StaffRole.MANAGER;
import static com.storerunner.domain.StaffRole.RUNNER;
import static com.storerunner.domain.TicketStatus.ALTERNATIVE_PROPOSED;
import static com.storerunner.domain.TicketStatus.FOUND;
import static com.storerunner.domain.TicketStatus.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.storerunner.domain.StaffRole;
import com.storerunner.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

/** Matrice rôle × endpoint, isolation entre magasins et noms par défaut issus du JWT. */
class AccessControlTest extends IntegrationTest {

    /** Chemins et corps : {s} magasin, {p} produit, {v} et {a} variantes, {t} {f} {q} tickets, {m} membre. */
    enum Endpoint {
        ME("GET", "/auth/me", null, 200, ASSOCIATE, RUNNER),
        PRODUCTS("GET", "/products?storeId={s}", null, 200, ASSOCIATE, RUNNER),
        LOOKUP("GET", "/products/lookup?storeId={s}&code={sku}", null, 200, ASSOCIATE),
        ALTERNATIVES("GET", "/products/{p}/alternatives?excludeVariantId={v}", null, 200, RUNNER),
        STOCK("PATCH", "/variants/{v}/stock", "{\"stockQuantity\":7}", 200, RUNNER),
        TICKETS("GET", "/tickets?storeId={s}", null, 200, ASSOCIATE, RUNNER),
        CREATE("POST", "/tickets", "{\"storeId\":{s},\"requestedVariantId\":{v},\"zoneLabel\":\"Femme\"}", 201, ASSOCIATE),
        TAKE("POST", "/tickets/{t}/found", "{}", 200, RUNNER),
        OUT_OF_STOCK("POST", "/tickets/{t}/out-of-stock", "{}", 200, RUNNER),
        PROPOSE("POST", "/tickets/{t}/propose-alternative", "{\"alternativeVariantId\":{a}}", 200, RUNNER),
        COMPLETE("POST", "/tickets/{f}/complete", "{}", 200, RUNNER),
        RESPOND("POST", "/tickets/{q}/alternative-response", "{\"accepted\":true}", 200, ASSOCIATE),
        CANCEL("POST", "/tickets/{t}/cancel", null, 200, ASSOCIATE),
        CANCEL_BY_CLIENT_REQUEST("POST", "/tickets/by-client-request/3f2b8c1e-9d47-4a6b-8e15-0c7a52d9f318/cancel",
                null, 200, ASSOCIATE),
        VAPID("GET", "/push/vapid-public-key", null, 200, ASSOCIATE, RUNNER),
        SUBSCRIBE_ASSOCIATE("POST", "/push/subscribe", subscription("ASSOCIATE"), 201, ASSOCIATE),
        SUBSCRIBE_RUNNER("POST", "/push/subscribe", subscription("RUNNER"), 201, RUNNER),
        UNSUBSCRIBE("DELETE", "/push/subscribe", "{\"endpoint\":\"{e}\"}", 204, ASSOCIATE, RUNNER),
        STATS("GET", "/stores/{s}/stats/today", null, 200, ASSOCIATE, RUNNER),
        STAFF_LIST("GET", "/admin/staff", null, 200),
        STAFF_CREATE("POST", "/admin/staff", "{\"name\":\"Nouveau\",\"role\":\"RUNNER\",\"pin\":\"2468\"}", 201),
        STAFF_PATCH("PATCH", "/admin/staff/{m}", "{\"name\":\"Renomme\"}", 200),
        PRODUCT_CREATE("POST", "/admin/products",
                "{\"sku\":\"N-1\",\"name\":\"N\",\"brand\":\"B\",\"category\":\"c\"}", 201),
        PRODUCT_PATCH("PATCH", "/admin/products/{p}", "{\"name\":\"Renomme\"}", 200),
        VARIANT_CREATE("POST", "/admin/products/{p}/variants",
                "{\"variantSku\":\"N-1-8\",\"size\":\"12\",\"color\":\"Vert\",\"stockQuantity\":1}", 201),
        VARIANT_PATCH("PATCH", "/admin/variants/{v}", "{\"color\":\"Rouge\"}", 200),
        INVENTORY_IMPORT("POST", "/admin/inventory/import",
                "{\"mode\":\"STOCK_ONLY\",\"items\":[{\"variantSku\":\"N-1-8\",\"stockQuantity\":1}]}", 200);

        final HttpMethod method;
        final String path;
        final String json;
        final int success;
        final Set<StaffRole> roles = EnumSet.of(MANAGER);

        Endpoint(String method, String path, String json, int success, StaffRole... roles) {
            this.method = HttpMethod.valueOf(method);
            this.path = path;
            this.json = json;
            this.success = success;
            this.roles.addAll(Arrays.asList(roles));
        }

        private static String subscription(String role) {
            return "{\"storeId\":{s},\"role\":\"" + role + "\",\"endpoint\":\"{e}\","
                    + "\"keys\":{\"p256dh\":\"k\",\"auth\":\"a\"}}";
        }

        /** Endpoints dont la requête désigne un magasin, directement ou par une entité. */
        boolean targetsAStore() {
            return !EnumSet.of(ME, CANCEL_BY_CLIENT_REQUEST, VAPID, STAFF_LIST, STAFF_CREATE, PRODUCT_CREATE,
                    INVENTORY_IMPORT).contains(this);
        }
    }

    private String endpoint() {
        return "https://fcm.googleapis.com/fcm/send/" + storeId;
    }

    /** Remplace les jetons par des entités du magasin {@link #storeId}, puis envoie la requête. */
    private Reply call(Endpoint endpoint, String token) throws Exception {
        if (endpoint == Endpoint.UNSUBSCRIBE) {
            jdbc.update("INSERT INTO push_subscriptions (store_id, role, endpoint, p256dh, auth) "
                    + "VALUES (?, 'RUNNER', ?, 'k', 'a')", storeId, endpoint());
        }
        String sku = jdbc.queryForObject("SELECT sku FROM products WHERE id = ?", String.class, productId);
        String[][] values = {
            {"{sku}", sku}, {"{s}", "" + storeId}, {"{p}", "" + productId}, {"{v}", "" + requested},
            {"{a}", "" + alternative}, {"{t}", "" + ticketIn(PENDING)}, {"{f}", "" + ticketIn(FOUND)},
            {"{q}", "" + ticketIn(ALTERNATIVE_PROPOSED)}, {"{e}", endpoint()},
            {"{m}", "" + newStaff(storeId, "Cible", RUNNER, "7531", true)}};
        String path = endpoint.path;
        String json = endpoint.json;
        for (String[] value : values) {
            path = path.replace(value[0], value[1]);
            json = json == null ? null : json.replace(value[0], value[1]);
        }
        var builder = request(endpoint.method, "/api/v1" + path).with(as(token));
        if (json != null) {
            builder.contentType(MediaType.APPLICATION_JSON).content(json);
        }
        var response = anonymous.perform(builder).andReturn().getResponse();
        return new Reply(response.getStatus(), mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8)));
    }

    static Stream<Arguments> matrix() {
        return Arrays.stream(Endpoint.values())
                .flatMap(e -> Arrays.stream(StaffRole.values()).map(role -> Arguments.of(e, role)));
    }

    @ParameterizedTest(name = "{0} par {1}")
    @MethodSource("matrix")
    void rolesAreEnforced(Endpoint endpoint, StaffRole role) throws Exception {
        String token = token(storeId, role);

        Reply reply = call(endpoint, token);

        if (endpoint.roles.contains(role)) {
            assertThat(reply.status()).isEqualTo(endpoint.success);
        } else {
            assertForbiddenWithoutEffect(reply);
        }
    }

    static Stream<Endpoint> storeScoped() {
        return Arrays.stream(Endpoint.values()).filter(Endpoint::targetsAStore);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("storeScoped")
    void anotherStoreIsForbiddenEvenForAManager(Endpoint endpoint) throws Exception {
        assertForbiddenWithoutEffect(call(endpoint, token(newStore(), MANAGER)));
    }

    private void assertForbiddenWithoutEffect(Reply reply) {
        assertThat(reply.status()).isEqualTo(403);
        assertThat(reply.code()).isEqualTo("FORBIDDEN");
        assertThat(reply.body()).hasSize(3);
        assertThat(events.forStore(storeId)).isEmpty();
        assertThat(jdbc.queryForList("SELECT status FROM tickets WHERE store_id = ? ORDER BY id", String.class, storeId))
                .containsExactly("PENDING", "FOUND", "ALTERNATIVE_PROPOSED");
        assertThat(stockOf(requested)).isEqualTo(2);
        assertThat(jdbc.queryForList("SELECT name FROM products WHERE store_id = ?", String.class, storeId))
                .containsExactly("Air Max 90");
        assertThat(jdbc.queryForList(
                "SELECT color FROM product_variants WHERE product_id = ?", String.class, productId))
                .containsExactly("Noir", "Noir");
        assertThat(jdbc.queryForList("SELECT name FROM staff_members WHERE store_id = ?", String.class, storeId))
                .contains("Cible").doesNotContain("Renomme", "Nouveau");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM push_subscriptions WHERE store_id = ? AND p256dh = 'k'",
                Integer.class, storeId)).isLessThanOrEqualTo(1);
    }

    /** Refuser la suppression doit laisser l'abonnement de l'autre magasin en place. */
    @Test
    void anotherStoresPushSubscriptionSurvives() throws Exception {
        call(Endpoint.UNSUBSCRIBE, token(newStore(), MANAGER));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM push_subscriptions WHERE endpoint = ?",
                Integer.class, endpoint())).isEqualTo(1);
    }

    /** Une route appelée sans le bon rôle est refusée avant toute validation du corps. */
    @Test
    void roleIsCheckedBeforeTheBody() throws Exception {
        long ticket = ticketIn(PENDING);
        assertThat(postJson("/tickets/" + ticket + "/found", "{", as(token(storeId, ASSOCIATE))).status())
                .isEqualTo(403);
    }

    // --- noms par défaut ---

    @ParameterizedTest(name = "associateName {0}")
    @ValueSource(strings = {"", ",\"associateName\":null", ",\"associateName\":\"\"", ",\"associateName\":\"  \""})
    void associateNameDefaultsToTheAuthenticatedName(String field) throws Exception {
        Reply reply = postJson("/tickets", "{\"storeId\":%d,\"requestedVariantId\":%d,\"zoneLabel\":\"Femme\"%s}"
                .formatted(storeId, requested, field), as(token(storeId, ASSOCIATE, "Lina")));
        assertThat(reply.status()).isEqualTo(201);
        assertThat(reply.body().get("associateName").asText()).isEqualTo("Lina");
    }

    /** {@code null} : ni corps ni Content-Type. {@code ""} : Content-Type JSON sans corps. */
    @ParameterizedTest(name = "corps [{0}]")
    @NullSource
    @ValueSource(strings = {"", "{}", "{\"runnerName\":null}", "{\"runnerName\":\"\"}", "{\"runnerName\":\"  \"}"})
    void runnerNameDefaultsToTheAuthenticatedName(String json) throws Exception {
        var sam = as(token(storeId, RUNNER, "Sam"));
        long found = ticketIn(PENDING);

        assertThat(postJson("/tickets/" + found + "/found", json, sam).body().get("runnerName").asText())
                .isEqualTo("Sam");
        assertThat(postJson("/tickets/" + ticketIn(PENDING) + "/out-of-stock", json, sam)
                .body().at("/ticket/runnerName").asText()).isEqualTo("Sam");
        assertThat(postJson("/tickets/" + found + "/complete", json, as(token(storeId, RUNNER, "Lou")))
                .body().get("runnerName").asText()).isEqualTo("Lou");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "\"runnerName\":null,", "\"runnerName\":\" \","})
    void proposalRunnerNameDefaultsToTheAuthenticatedName(String field) throws Exception {
        Reply reply = postJson("/tickets/" + ticketIn(PENDING) + "/propose-alternative",
                "{" + field + "\"alternativeVariantId\":" + alternative + "}", as(token(storeId, RUNNER, "Sam")));
        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().get("runnerName").asText()).isEqualTo("Sam");
    }

    @ParameterizedTest
    @EnumSource(value = StaffRole.class, names = {"RUNNER", "MANAGER"})
    void aGivenRunnerNameWins(StaffRole role) throws Exception {
        assertThat(postJson("/tickets/" + ticketIn(PENDING) + "/found", runner("Alex"), as(token(storeId, role)))
                .body().get("runnerName").asText()).isEqualTo("Alex");
    }
}
