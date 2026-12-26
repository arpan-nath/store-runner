package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.TicketStatus;
import com.storerunner.support.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

/** Forme des réponses, filtres, validations et format d'erreur (§1, §4). */
class RestApiTest extends IntegrationTest {

    private static final String ISO_MILLIS = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z";

    private void expectError(ResultActions result, int httpStatus, String code) throws Exception {
        result.andExpect(status().is(httpStatus))
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(jsonPath("$.message").isNotEmpty())
                .andExpect(jsonPath("$.timestamp").value(matchesPattern(ISO_MILLIS)));
    }

    private ResultActions send(String path, String json) throws Exception {
        return mvc.perform(post("/api/v1" + path).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private ResultActions patchStock(Object variantId, String json) throws Exception {
        return mvc.perform(patch("/api/v1/variants/" + variantId + "/stock")
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private static List<String> fields(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }

    // --- health, CORS, erreurs génériques ---

    @Test
    void health() throws Exception {
        mvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.timestamp").value(matchesPattern(ISO_MILLIS)));
    }

    @Test
    void corsAllowsOnlyTheConfiguredOrigin() throws Exception {
        mvc.perform(options("/api/v1/tickets").header("Origin", "http://localhost:3000")
                        .header("Access-Control-Request-Method", "PATCH"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:3000"));
        mvc.perform(options("/api/v1/tickets").header("Origin", "http://evil.example")
                        .header("Access-Control-Request-Method", "PATCH"))
                .andExpect(status().isForbidden());
    }

    @Test
    void frameworkErrorsUseTheStandardFormat() throws Exception {
        expectError(mvc.perform(get("/api/v1/inconnu")), 404, "VALIDATION_ERROR");
        expectError(mvc.perform(delete("/api/v1/tickets")), 405, "VALIDATION_ERROR");
        expectError(mvc.perform(post("/api/v1/tickets").contentType(MediaType.TEXT_PLAIN).content("x")),
                415, "VALIDATION_ERROR");
    }

    // --- products ---

    @Test
    void productsHaveTheContractShape() throws Exception {
        Reply reply = getJson("/products?storeId=" + storeId);

        assertThat(fields(reply.body())).containsExactly("storeId", "items");
        JsonNode product = reply.body().at("/items/0");
        assertThat(fields(product)).containsExactly(
                "id", "storeId", "sku", "name", "brand", "category", "imageUrl", "createdAt", "variants");
        assertThat(product.get("createdAt").asText()).matches(ISO_MILLIS);
        JsonNode variant = product.at("/variants/0");
        assertThat(fields(variant)).containsExactly("id", "productId", "variantSku", "size", "color",
                "stockQuantity", "isAvailable", "locationCode", "updatedAt");
        assertThat(variant.get("updatedAt").asText()).matches(ISO_MILLIS);
        assertThat(variant.get("isAvailable").isBoolean()).isTrue();
    }

    @Test
    void productsAreFilteredByTextCategoryAndStock() throws Exception {
        long bag = newProduct(storeId, "Tabby 100%", "Coach", "sacs");
        newVariant(bag, "Unique", "Noir", 0, false);
        long out = newVariant(productId, "9", "Noir", 4, false);
        String base = "/api/v1/products?storeId=" + storeId;

        mvc.perform(get(base)).andExpect(jsonPath("$.items", hasSize(2)));
        mvc.perform(get(base + "&q=niKE")).andExpect(jsonPath("$.items[*].id", contains((int) productId)));
        mvc.perform(get(base + "&q=tabby")).andExpect(jsonPath("$.items[*].id", contains((int) bag)));
        // Les jokers SQL saisis par l'utilisateur sont littéraux.
        mvc.perform(get(base).param("q", "%")).andExpect(jsonPath("$.items[*].id", contains((int) bag)));
        mvc.perform(get(base).param("q", "_")).andExpect(jsonPath("$.items", hasSize(0)));
        mvc.perform(get(base + "&category=sacs")).andExpect(jsonPath("$.items[*].id", contains((int) bag)));
        mvc.perform(get(base + "&category=sac")).andExpect(jsonPath("$.items", hasSize(0)));
        mvc.perform(get(base + "&inStockOnly=true"))
                .andExpect(jsonPath("$.items[*].id", contains((int) productId)))
                .andExpect(jsonPath("$.items[0].variants[*].id", contains((int) requested, (int) alternative)));
        mvc.perform(get(base + "&q=nike"))
                .andExpect(jsonPath("$.items[0].variants[*].id",
                        contains((int) requested, (int) alternative, (int) out)));
    }

    @Test
    void productsErrors() throws Exception {
        expectError(mvc.perform(get("/api/v1/products")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/products?storeId=abc")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/products?storeId=1&inStockOnly=peut-etre")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/products?storeId=999999999")), 404, "STORE_NOT_FOUND");
    }

    // --- alternatives ---

    @Test
    void alternativesAreInStockAndNaturallySorted() throws Exception {
        newVariant(productId, "10", "Noir", 1, true);
        newVariant(productId, "7.5", "Noir", 1, true);
        newVariant(productId, "8", "Blanc", 1, true);
        newVariant(productId, "8.5", "Blanc", 1, true);
        newVariant(productId, "M", "Noir", 1, true);
        newVariant(productId, "9", "Noir", 0, false);
        newVariant(productId, "9.5", "Noir", 3, false);
        newVariant(productId, "11", "Noir", 0, true);

        Reply reply = getJson("/products/" + productId + "/alternatives?excludeVariantId=" + requested);

        assertThat(fields(reply.body())).containsExactly("productId", "excludeVariantId", "items");
        List<String> order = new ArrayList<>();
        reply.body().get("items").forEach(v -> order.add(v.get("size").asText() + " " + v.get("color").asText()));
        assertThat(order).containsExactly("7.5 Noir", "8 Blanc", "8.5 Blanc", "8.5 Noir", "10 Noir", "M Noir");
    }

    @Test
    void alternativesErrorsAndEmptyList() throws Exception {
        long other = newProduct(storeId, "Samba", "Adidas", "chaussures");
        long only = newVariant(other, "8", "Noir", 1, true);
        String base = "/api/v1/products/";

        mvc.perform(get(base + other + "/alternatives?excludeVariantId=" + only))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items", hasSize(0)));
        expectError(mvc.perform(get(base + productId + "/alternatives")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get(base + "999999999/alternatives?excludeVariantId=" + only)), 404, "PRODUCT_NOT_FOUND");
        expectError(mvc.perform(get(base + productId + "/alternatives?excludeVariantId=" + only)), 404, "VARIANT_NOT_FOUND");
        expectError(mvc.perform(get(base + productId + "/alternatives?excludeVariantId=999999999")), 404, "VARIANT_NOT_FOUND");
    }

    // --- stock ---

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "{\"stockQuantity\":0}                      | 0 | false",
        "{\"stockQuantity\":4}                      | 4 | true",
        "{\"stockQuantity\":0,\"isAvailable\":true} | 0 | true",
        "{\"stockQuantity\":4,\"isAvailable\":false}| 4 | false",
        "{\"isAvailable\":false}                    | 2 | false"
    })
    void patchStockRules(String json, int stock, boolean available) throws Exception {
        patchStock(requested, json)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(9))
                .andExpect(jsonPath("$.id").value(requested))
                .andExpect(jsonPath("$.stockQuantity").value(stock))
                .andExpect(jsonPath("$.isAvailable").value(available));

        assertThat(stockOf(requested)).isEqualTo(stock);
        assertThat(availableOf(requested)).isEqualTo(available);
        assertThat(events.typesForStore(storeId)).containsExactly("INVENTORY_UPDATED");
        assertThat(events.forStore(storeId).get(0).body().at("/payload/stockQuantity").asInt()).isEqualTo(stock);
    }

    @Test
    void patchReopensAVariantWithPositiveStock() throws Exception {
        setStock(requested, 0, false);
        patchStock(requested, "{\"stockQuantity\":1}").andExpect(jsonPath("$.isAvailable").value(true));
        assertThat(createTicket(storeId, requested).status()).isEqualTo(201);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "", "{", "{\"stockQuantity\":-1}", "{\"stockQuantity\":\"4\"}",
        "{\"stockQuantity\":1.5}", "{\"stockQuantity\":99999999999}", "{\"isAvailable\":\"oui\"}", "{\"isAvailable\":1}"})
    void patchStockValidation(String json) throws Exception {
        expectError(patchStock(requested, json), 400, "VALIDATION_ERROR");
        assertThat(stockOf(requested)).isEqualTo(2);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void patchUnknownVariant() throws Exception {
        expectError(patchStock(999999999, "{\"stockQuantity\":1}"), 404, "VARIANT_NOT_FOUND");
        expectError(patchStock("abc", "{\"stockQuantity\":1}"), 400, "VALIDATION_ERROR");
    }

    // --- tickets ---

    @Test
    void createdTicketHasTheContractShape() throws Exception {
        Reply reply = createTicket(storeId, requested);

        assertThat(reply.status()).isEqualTo(201);
        JsonNode ticket = reply.body();
        assertThat(fields(ticket)).containsExactly("id", "storeId", "ticketNumber", "requestedVariantId",
                "alternativeVariantId", "associateName", "zoneLabel", "status", "runnerName", "createdAt",
                "updatedAt", "resolvedAt", "requestedVariant", "alternativeVariant");
        assertThat(ticket.get("status").asText()).isEqualTo("PENDING");
        assertThat(ticket.get("ticketNumber").asInt()).isEqualTo(1);
        assertThat(ticket.get("alternativeVariantId").isNull()).isTrue();
        assertThat(ticket.get("alternativeVariant").isNull()).isTrue();
        assertThat(ticket.get("createdAt").asText()).matches(ISO_MILLIS);
        assertThat(fields(ticket.get("requestedVariant"))).containsExactly("id", "productId", "variantSku", "size",
                "color", "stockQuantity", "isAvailable", "locationCode", "updatedAt", "product");
        assertThat(fields(ticket.at("/requestedVariant/product")))
                .containsExactly("id", "sku", "name", "brand", "category", "imageUrl");

        // L'instant stocké est bien en UTC et relu à l'identique.
        assertThat(Duration.between(Instant.parse(ticket.get("createdAt").asText()), Instant.now()).abs())
                .isLessThan(Duration.ofMinutes(1));
        assertThat(getJson("/tickets?storeId=" + storeId).body().at("/items/0")).isEqualTo(ticket);
    }

    @Test
    void outOfStockResponseUsesThePersistedTicketShape() throws Exception {
        Reply reply = action(ticketIn(TicketStatus.PENDING), "out-of-stock", runner("Alex"));

        assertThat(fields(reply.body())).containsExactly("ticket", "variant");
        assertThat(fields(reply.body().get("ticket"))).containsExactly("id", "storeId", "ticketNumber",
                "requestedVariantId", "alternativeVariantId", "associateName", "zoneLabel", "status", "runnerName",
                "createdAt", "updatedAt", "resolvedAt");
        assertThat(fields(reply.body().get("variant"))).hasSize(9);
    }

    @Test
    void activeQueueExcludesTerminalTicketsAndIsOldestFirst() throws Exception {
        for (TicketStatus status : TicketStatus.values()) {
            ticketIn(status);
        }
        // Le plus récent en numéro devient le plus ancien en date.
        long oldest = ticketIn(TicketStatus.PENDING);
        jdbc.update("UPDATE tickets SET created_at = '2020-01-01 00:00:00' WHERE id = ?", oldest);

        JsonNode body = getJson("/tickets?storeId=" + storeId).body();

        assertThat(fields(body)).containsExactly("storeId", "status", "items");
        assertThat(body.get("status").asText()).isEqualTo("ACTIVE");
        assertThat(body.at("/items/0/id").asLong()).isEqualTo(oldest);
        assertThat(body.at("/items/0/createdAt").asText()).isEqualTo("2020-01-01T00:00:00.000Z");
        List<String> statuses = new ArrayList<>();
        body.get("items").forEach(t -> statuses.add(t.get("status").asText()));
        assertThat(statuses).containsExactly("PENDING", "PENDING", "FOUND", "ALTERNATIVE_PROPOSED",
                "ALTERNATIVE_ACCEPTED", "ALTERNATIVE_DECLINED");
        assertThat(body.at("/items/3/alternativeVariant/product/name").asText()).isEqualTo("Air Max 90");

        JsonNode completed = getJson("/tickets?storeId=" + storeId + "&status=COMPLETED").body();
        assertThat(completed.get("status").asText()).isEqualTo("COMPLETED");
        assertThat(completed.get("items")).hasSize(1);
    }

    @Test
    void ticketListErrors() throws Exception {
        expectError(mvc.perform(get("/api/v1/tickets")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/tickets?storeId=" + storeId + "&status=NOPE")), 400, "VALIDATION_ERROR");
        expectError(mvc.perform(get("/api/v1/tickets?storeId=999999999")), 404, "STORE_NOT_FOUND");
    }

    @Test
    void createValidation() throws Exception {
        String valid = "{\"storeId\":%d,\"requestedVariantId\":%d,\"associateName\":%s,\"zoneLabel\":%s}";
        for (String json : List.of(
                "{}", "", "[]",
                "{\"requestedVariantId\":1,\"associateName\":\"A\",\"zoneLabel\":\"B\"}",
                "{\"storeId\":1,\"associateName\":\"A\",\"zoneLabel\":\"B\"}",
                valid.formatted(storeId, requested, "\"  \"", "\"B\""),
                valid.formatted(storeId, requested, "null", "\"B\""),
                valid.formatted(storeId, requested, "\"A\"", "\"\""),
                valid.formatted(storeId, requested, "123", "\"B\""),
                valid.formatted(storeId, requested, "\"" + "x".repeat(81) + "\"", "\"B\""))) {
            expectError(send("/tickets", json), 400, "VALIDATION_ERROR");
        }
        assertThat(ticketCount()).isZero();
        send("/tickets", valid.formatted(storeId, requested, "\"" + "x".repeat(80) + "\"", "\"B\""))
                .andExpect(status().isCreated());
    }

    @Test
    void createNotFound() throws Exception {
        assertThat(createTicket(999999999, requested).code()).isEqualTo("STORE_NOT_FOUND");
        Reply reply = createTicket(storeId, 999999999);
        assertThat(reply.status()).isEqualTo(404);
        assertThat(reply.code()).isEqualTo("VARIANT_NOT_FOUND");
    }

    @Test
    void actionValidation() throws Exception {
        String ticket = "/tickets/" + ticketIn(TicketStatus.PENDING);
        for (String action : List.of("/found", "/out-of-stock")) {
            expectError(send(ticket + action, "{}"), 400, "VALIDATION_ERROR");
            expectError(send(ticket + action, runner("")), 400, "VALIDATION_ERROR");
            expectError(send(ticket + action, runner("x".repeat(81))), 400, "VALIDATION_ERROR");
            expectError(mvc.perform(post("/api/v1" + ticket + action)), 400, "VALIDATION_ERROR");
        }
        expectError(send(ticket + "/propose-alternative", runner("Alex")), 400, "VALIDATION_ERROR");
        expectError(send(ticket + "/propose-alternative", "{\"alternativeVariantId\":1}"), 400, "VALIDATION_ERROR");
        expectError(send(ticket + "/alternative-response", "{}"), 400, "VALIDATION_ERROR");
        expectError(send(ticket + "/alternative-response", "{\"accepted\":\"true\"}"), 400, "VALIDATION_ERROR");
        expectError(send(ticket + "/complete", runner(" ")), 400, "VALIDATION_ERROR");
        expectError(send(ticket + "/complete", runner("x".repeat(81))), 400, "VALIDATION_ERROR");
        expectError(send("/tickets/abc/found", runner("Alex")), 400, "VALIDATION_ERROR");
    }

    @Test
    void actionsOnUnknownTicketOrVariant() throws Exception {
        for (String action : List.of("found", "out-of-stock", "complete")) {
            expectError(send("/tickets/999999999/" + action, runner("Alex")), 404, "TICKET_NOT_FOUND");
        }
        expectError(send("/tickets/999999999/propose-alternative", propose(alternative)), 404, "TICKET_NOT_FOUND");
        expectError(send("/tickets/999999999/alternative-response", accepted(true)), 404, "TICKET_NOT_FOUND");
        expectError(send("/tickets/" + ticketIn(TicketStatus.PENDING) + "/propose-alternative", propose(999999999)),
                404, "VARIANT_NOT_FOUND");
    }

    private Reply getJson(String path) throws Exception {
        var response = mvc.perform(get("/api/v1" + path)).andExpect(status().isOk()).andReturn().getResponse();
        return new Reply(response.getStatus(),
                mapper.readTree(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)));
    }
}
