package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.Callable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

/** Gestion du catalogue par un MANAGER, et diffusion INVENTORY_UPDATED post-commit. */
class AdminCatalogTest extends IntegrationTest {

    private static final String PRODUCT =
            "\"sku\":\"SAMBA\",\"name\":\"Samba OG\",\"brand\":\"Adidas\",\"category\":\"chaussures\"";

    private Reply send(String method, String path, String json) throws Exception {
        var response = mvc.perform(request(HttpMethod.valueOf(method), "/api/v1/admin" + path)
                .contentType(MediaType.APPLICATION_JSON).content(json)).andReturn().getResponse();
        return new Reply(response.getStatus(), mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8)));
    }

    private Reply createProduct(String json) throws Exception {
        return send("POST", "/products", json);
    }

    private Reply addVariant(long product, String json) throws Exception {
        return send("POST", "/products/" + product + "/variants", json);
    }

    private Reply patchVariant(long variant, String json) throws Exception {
        return send("PATCH", "/variants/" + variant, json);
    }

    private static String variant(String sku, String size, String color, int stock) {
        return "{\"variantSku\":\"%s\",\"size\":\"%s\",\"color\":\"%s\",\"stockQuantity\":%d}"
                .formatted(sku, size, color, stock);
    }

    private static void assertError(Reply reply, int status, String code) {
        assertThat(reply.status()).isEqualTo(status);
        assertThat(reply.code()).isEqualTo(code);
        assertThat(reply.body()).hasSize(3);
    }

    private JsonNode catalogEntry(long product) throws Exception {
        JsonNode items = mapper.readTree(mvc.perform(get("/api/v1/products?storeId=" + storeId))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8)).get("items");
        for (JsonNode item : items) {
            if (item.get("id").asLong() == product) {
                return item;
            }
        }
        throw new AssertionError("produit absent du catalogue");
    }

    private int productCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE store_id = ?", Integer.class, storeId);
    }

    private void setSku(long variantId, String sku) {
        jdbc.update("UPDATE product_variants SET variant_sku = ? WHERE id = ?", sku, variantId);
    }

    private static <T> T call(Callable<T> callable) {
        try {
            return callable.call();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    // --- produits ---

    @Test
    void createdProductHasTheCatalogShape() throws Exception {
        Reply reply = createProduct("""
                {"sku":" SAMBA ","name":"Samba OG","brand":"Adidas","category":"chaussures",
                 "imageUrl":"https://cdn.example/samba.jpg","variants":[
                  {"variantSku":"SAMBA-10","size":"10","color":"Noir","stockQuantity":0},
                  {"variantSku":"SAMBA-8","size":"8","color":"Noir","stockQuantity":3,"locationCode":"B-1"},
                  {"variantSku":"SAMBA-9","size":"9","color":"Noir","stockQuantity":3,"isAvailable":false}]}""");

        assertThat(reply.status()).isEqualTo(201);
        assertThat(reply.body().get("storeId").asLong()).isEqualTo(storeId);
        assertThat(reply.body().get("sku").asText()).isEqualTo("SAMBA");
        JsonNode variants = reply.body().get("variants");
        assertThat(variants).extracting(v -> v.get("size").asText()).containsExactly("8", "9", "10");
        assertThat(variants).extracting(v -> v.get("isAvailable").asBoolean()).containsExactly(true, false, false);
        assertThat(variants.get(0).get("locationCode").asText()).isEqualTo("B-1");
        assertThat(variants.get(1).get("locationCode").isNull()).isTrue();
        // Même objet que dans GET /products, horodatages compris.
        assertThat(catalogEntry(reply.body().get("id").asLong())).isEqualTo(reply.body());
    }

    @Test
    void variantsAndImageAreOptional() throws Exception {
        Reply reply = createProduct("{" + PRODUCT + "}");
        assertThat(reply.status()).isEqualTo(201);
        assertThat(reply.body().get("variants")).isEmpty();
        assertThat(reply.body().get("imageUrl").isNull()).isTrue();
    }

    @Test
    void productSkuIsUniquePerStoreIgnoringCase() throws Exception {
        jdbc.update("UPDATE products SET sku = 'samba' WHERE id = ?", newProduct(newStore(), "Autre", "B", "c"));
        assertThat(createProduct("{" + PRODUCT + "}").status()).isEqualTo(201);
        assertError(createProduct("{" + PRODUCT.replace("SAMBA", "samba") + "}"), 409, "PRODUCT_SKU_EXISTS");

        assertError(send("PATCH", "/products/" + productId, "{\"sku\":\"Samba\"}"), 409, "PRODUCT_SKU_EXISTS");
        assertThat(productCount()).isEqualTo(2);
    }

    @Test
    void conflictingVariantsCancelTheWholeProduct() throws Exception {
        setSku(requested, "DEJA-PRIS");
        for (String variants : List.of(
                variant("A", "8", "Noir", 1) + "," + variant("a", "9", "Noir", 1),
                variant("A", "8", "Noir", 1) + "," + variant("B", "8", "noir", 1),
                variant("A", "8", "Noir", 1) + "," + variant("deja-pris", "9", "Noir", 1))) {
            assertError(createProduct("{" + PRODUCT + ",\"variants\":[" + variants + "]}"), 409, "VARIANT_CONFLICT");
        }
        assertThat(productCount()).isEqualTo(1);
    }

    @Test
    void productValidation() throws Exception {
        for (String json : List.of("", "{}", "[]",
                "{" + PRODUCT.replace("SAMBA", " ") + "}",
                "{" + PRODUCT.replace("SAMBA", "x".repeat(65)) + "}",
                "{" + PRODUCT.replace("Samba OG", "x".repeat(181)) + "}",
                "{" + PRODUCT.replace("Adidas", "x".repeat(121)) + "}",
                "{" + PRODUCT.replace("chaussures", "x".repeat(81)) + "}",
                "{" + PRODUCT + ",\"imageUrl\":\"" + "x".repeat(513) + "\"}",
                "{" + PRODUCT + ",\"variants\":[null]}",
                "{" + PRODUCT + ",\"variants\":[" + variant("A", "8", "Noir", -1) + "]}",
                "{" + PRODUCT + ",\"variants\":[{\"variantSku\":\"A\",\"size\":\"8\",\"color\":\"Noir\"}]}")) {
            assertError(createProduct(json), 400, "VALIDATION_ERROR");
        }
        assertThat(productCount()).isEqualTo(1);
        assertThat(createProduct("{" + PRODUCT.replace("SAMBA", "x".repeat(64)).replace("Samba OG", "x".repeat(180))
                .replace("Adidas", "x".repeat(120)).replace("chaussures", "x".repeat(80)) + "}").status()).isEqualTo(201);
    }

    @Test
    void productIsPartiallyUpdated() throws Exception {
        JsonNode before = catalogEntry(productId);

        Reply reply = send("PATCH", "/products/" + productId,
                "{\"name\":\" Air Max 95 \",\"imageUrl\":\"https://cdn.example/95.jpg\"}");

        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().get("name").asText()).isEqualTo("Air Max 95");
        assertThat(reply.body().get("sku")).isEqualTo(before.get("sku"));
        assertThat(reply.body().get("variants")).isEqualTo(before.get("variants"));
        assertThat(catalogEntry(productId)).isEqualTo(reply.body());
        // Chaîne vide : le champ facultatif est effacé.
        assertThat(send("PATCH", "/products/" + productId, "{\"imageUrl\":\"\"}").body().get("imageUrl").isNull())
                .isTrue();
        // Reprendre son propre SKU n'est pas un conflit.
        assertThat(send("PATCH", "/products/" + productId, "{\"sku\":\"" + before.get("sku").asText().toUpperCase()
                + "\"}").status()).isEqualTo(200);
    }

    @Test
    void productErrors() throws Exception {
        long foreign = newProduct(newStore(), "Ailleurs", "B", "c");
        assertError(send("PATCH", "/products/" + foreign, "{\"name\":\"X\"}"), 403, "FORBIDDEN");
        assertError(send("PATCH", "/products/999999999", "{\"name\":\"X\"}"), 404, "PRODUCT_NOT_FOUND");
        assertError(addVariant(foreign, variant("A", "8", "Noir", 1)), 403, "FORBIDDEN");
        assertError(addVariant(999999999, variant("A", "8", "Noir", 1)), 404, "PRODUCT_NOT_FOUND");
        for (String json : List.of("", "{}", "{\"name\":\"\"}", "{\"sku\":\"" + "x".repeat(65) + "\"}")) {
            assertError(send("PATCH", "/products/" + productId, json), 400, "VALIDATION_ERROR");
        }
    }

    // --- variantes ---

    @Test
    void createdVariantIsReturnedAndBroadcast() throws Exception {
        Reply reply = addVariant(productId, variant(" AM-12 ", "12", "Vert", 4));

        assertThat(reply.status()).isEqualTo(201);
        assertThat(reply.body()).hasSize(9);
        assertThat(reply.body().get("productId").asLong()).isEqualTo(productId);
        assertThat(reply.body().get("variantSku").asText()).isEqualTo("AM-12");
        assertThat(reply.body().get("isAvailable").asBoolean()).isTrue();
        assertThat(catalogEntry(productId).get("variants")).contains(reply.body());
        assertBroadcast(reply.body());
    }

    private void assertBroadcast(JsonNode variant) {
        assertThat(events.typesForStore(storeId)).containsExactly("INVENTORY_UPDATED");
        var event = events.forStore(storeId).getFirst();
        assertThat(event.destination()).isEqualTo("/topic/stores/" + storeId + "/inventory");
        assertThat(event.body().get("payload")).isEqualTo(variant);
    }

    @Test
    void variantConflicts() throws Exception {
        setSku(requested, "AM-8");
        long samba = newProduct(storeId, "Samba", "Adidas", "chaussures");
        assertError(addVariant(productId, variant("am-8", "12", "Vert", 1)), 409, "VARIANT_CONFLICT");
        // Un code scanné doit désigner une seule variante du magasin.
        assertError(addVariant(samba, variant("AM-8", "12", "Vert", 1)), 409, "VARIANT_CONFLICT");
        assertError(addVariant(productId, variant("AM-NEW", "8", "NOIR", 1)), 409, "VARIANT_CONFLICT");
        assertError(patchVariant(alternative, "{\"variantSku\":\"AM-8\"}"), 409, "VARIANT_CONFLICT");
        assertError(patchVariant(alternative, "{\"size\":\"8\"}"), 409, "VARIANT_CONFLICT");
        assertThat(events.forStore(storeId)).isEmpty();

        assertThat(addVariant(samba, variant("SAMBA-8", "8", "Noir", 1)).status()).isEqualTo(201);
        assertThat(patchVariant(requested, "{\"variantSku\":\"am-8\",\"size\":\"8\",\"color\":\"Noir\"}").status())
                .isEqualTo(200);
    }

    @Test
    void variantIsPartiallyUpdatedAndBroadcast() throws Exception {
        Reply reply = patchVariant(requested, "{\"size\":\"9\",\"locationCode\":\" Z-9 \"}");

        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().get("size").asText()).isEqualTo("9");
        assertThat(reply.body().get("color").asText()).isEqualTo("Noir");
        assertThat(reply.body().get("locationCode").asText()).isEqualTo("Z-9");
        assertThat(reply.body().get("stockQuantity").asInt()).isEqualTo(2);
        assertThat(catalogEntry(productId).get("variants")).contains(reply.body());
        assertBroadcast(reply.body());
        assertThat(patchVariant(requested, "{\"locationCode\":\"\"}").body().get("locationCode").isNull()).isTrue();
    }

    /** Mêmes règles que PATCH /variants/{id}/stock (§4.4). */
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "{\"stockQuantity\":0}                      | 0 | false",
        "{\"stockQuantity\":4}                      | 4 | true",
        "{\"stockQuantity\":4,\"isAvailable\":false}| 4 | false",
        "{\"isAvailable\":false}                    | 2 | false",
        "{\"color\":\"Rouge\"}                      | 2 | true"
    })
    void availabilityFollowsStock(String json, int stock, boolean available) throws Exception {
        patchVariant(requested, json);
        assertThat(stockOf(requested)).isEqualTo(stock);
        assertThat(availableOf(requested)).isEqualTo(available);
    }

    /** Modifier un autre champ ne remet pas en vente une variante retirée. */
    @Test
    void unrelatedUpdateKeepsAvailability() throws Exception {
        setStock(requested, 5, false);
        assertThat(patchVariant(requested, "{\"color\":\"Rouge\"}").body().get("isAvailable").asBoolean(true)).isFalse();
    }

    @Test
    void variantErrors() throws Exception {
        long foreign = newVariant(newProduct(newStore(), "Ailleurs", "B", "c"), "8", "Noir", 1, true);
        assertError(patchVariant(foreign, "{\"size\":\"9\"}"), 403, "FORBIDDEN");
        assertError(patchVariant(999999999, "{\"size\":\"9\"}"), 404, "VARIANT_NOT_FOUND");
        assertThat(stockOf(foreign)).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{}", "{\"stockQuantity\":-1}", "{\"stockQuantity\":\"4\"}", "{\"size\":\" \"}",
        "{\"isAvailable\":\"oui\"}", "{\"size\":\"123456789012345678901234567890123\"}",
        "{\"locationCode\":\"123456789012345678901234567890123\"}"})
    void variantPatchValidation(String json) throws Exception {
        assertError(patchVariant(requested, json), 400, "VALIDATION_ERROR");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void variantCreationValidation() throws Exception {
        for (String json : List.of("", "{}", variant("", "8", "Vert", 1), variant("A", "", "Vert", 1),
                variant("A", "8", " ", 1), variant("A", "8", "Vert", -1), variant("x".repeat(81), "8", "Vert", 1),
                variant("A", "x".repeat(33), "Vert", 1), variant("A", "8", "x".repeat(65), 1))) {
            assertError(addVariant(productId, json), 400, "VALIDATION_ERROR");
        }
        assertThat(events.forStore(storeId)).isEmpty();
    }

    // --- post-commit ---

    @Test
    void variantEventsWaitForTheCommit() {
        tx.executeWithoutResult(status -> {
            assertThat(call(() -> addVariant(productId, variant("A", "12", "Vert", 1))).status()).isEqualTo(201);
            assertThat(call(() -> patchVariant(requested, "{\"stockQuantity\":9}")).status()).isEqualTo(200);
            assertThat(events.forStore(storeId)).isEmpty();
        });
        assertThat(events.typesForStore(storeId)).containsExactly("INVENTORY_UPDATED", "INVENTORY_UPDATED");
    }

    @Test
    void variantEventsAreDroppedOnRollback() {
        tx.executeWithoutResult(status -> {
            assertThat(call(() -> addVariant(productId, variant("A", "12", "Vert", 1))).status()).isEqualTo(201);
            assertThat(call(() -> patchVariant(requested, "{\"stockQuantity\":9}")).status()).isEqualTo(200);
            status.setRollbackOnly();
        });
        assertThat(stockOf(requested)).isEqualTo(2);
        assertThat(events.forStore(storeId)).isEmpty();
    }
}
