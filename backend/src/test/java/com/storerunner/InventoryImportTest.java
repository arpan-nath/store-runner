package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.StaffRole;
import com.storerunner.support.EventRecorder.Recorded;
import com.storerunner.support.IntegrationTest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;

/** Import d'inventaire (§4.21) : règles par ligne, atomicité, dryRun et diffusion post-commit. */
class InventoryImportTest extends IntegrationTest {

    private static final String PATH = "/admin/inventory/import";

    /** Variantes du magasin avant l'import : 8 Noir (stock 2) et 8.5 Noir (stock 3), emplacement A-12. */
    @BeforeEach
    void nameExistingVariants() {
        jdbc.update("UPDATE products SET sku = 'AM90' WHERE id = ?", productId);
        setSku(requested, "AM90-8");
        setSku(alternative, "AM90-85");
    }

    private void setSku(long variantId, String sku) {
        jdbc.update("UPDATE product_variants SET variant_sku = ? WHERE id = ?", sku, variantId);
    }

    // --- requêtes ---

    /** Ligne complète ; {@code overrides} : champ, valeur, champ, valeur... */
    private static Map<String, Object> row(String sku, String variantSku, String size, String color, Integer stock,
            Object... overrides) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("sku", sku);
        row.put("name", "Jet Set Travel Tote");
        row.put("brand", "Michael Kors");
        row.put("category", "Sacs");
        row.put("variantSku", variantSku);
        row.put("size", size);
        row.put("color", color);
        row.put("stockQuantity", stock);
        for (int i = 0; i < overrides.length; i += 2) {
            row.put((String) overrides[i], overrides[i + 1]);
        }
        return row;
    }

    private static Map<String, Object> stock(String variantSku, Integer stock, Object... overrides) {
        Map<String, Object> row = row(null, variantSku, null, null, stock, overrides);
        row.values().removeIf(Objects::isNull);
        return row;
    }

    private Reply send(String mode, Boolean dryRun, List<?> items) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        if (mode != null) {
            body.put("mode", mode);
        }
        if (dryRun != null) {
            body.put("dryRun", dryRun);
        }
        body.put("items", items);
        return postJson(PATH, mapper.writeValueAsString(body));
    }

    private JsonNode report(String mode, Boolean dryRun, Object... items) throws Exception {
        Reply reply = send(mode, dryRun, Arrays.asList(items));
        assertThat(reply.status()).as("%s", reply.body()).isEqualTo(200);
        assertThat(reply.body()).hasSize(9);
        assertThat(reply.body().get("totalRows").asInt()).isEqualTo(items.length);
        return reply.body();
    }

    private JsonNode upsert(Object... items) throws Exception {
        return report("UPSERT", false, items);
    }

    // --- vérifications ---

    private static void assertCounts(JsonNode report, boolean applied, int products, int created, int updated,
            int skipped) {
        assertThat(report.get("errors")).as("errors").isEmpty();
        assertThat(report.get("errors").isArray()).isTrue();
        assertThat(report.get("applied").asBoolean()).as("applied").isEqualTo(applied);
        assertThat(List.of(report.get("productsCreated").asInt(), report.get("variantsCreated").asInt(),
                report.get("variantsUpdated").asInt(), report.get("skipped").asInt()))
                .as("produits, variantes créées, mises à jour, ignorées")
                .containsExactly(products, created, updated, skipped);
    }

    private static List<String> errors(JsonNode report) {
        List<String> errors = new ArrayList<>();
        report.get("errors").forEach(e -> {
            assertThat(e).hasSize(4);
            assertThat(e.get("message").asText()).isNotBlank();
            errors.add(e.get("row").asInt() + " " + e.get("variantSku").asText() + " " + e.get("code").asText());
        });
        return errors;
    }

    /** État complet du catalogue d'un magasin, horodatages compris. */
    private List<Map<String, Object>> catalog(long store) {
        List<Map<String, Object>> rows = new ArrayList<>(
                jdbc.queryForList("SELECT * FROM products WHERE store_id = ? ORDER BY id", store));
        rows.addAll(jdbc.queryForList("""
                SELECT v.* FROM product_variants v JOIN products p ON p.id = v.product_id
                WHERE p.store_id = ? ORDER BY v.id""", store));
        return rows;
    }

    /** L'import est refusé avec exactement ces erreurs, sans aucun effet. */
    private void assertRejected(String mode, List<String> expected, Object... items) throws Exception {
        var before = catalog(storeId);
        JsonNode report = report(mode, false, items);
        assertThat(errors(report)).containsExactlyElementsOf(expected);
        assertThat(report.get("applied").asBoolean(true)).isFalse();
        assertThat(report.get("dryRun").asBoolean(true)).isFalse();
        assertThat(catalog(storeId)).isEqualTo(before);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    private Map<String, Object> variant(long store, String variantSku) {
        return jdbc.queryForMap("""
                SELECT v.*, p.sku, p.name, p.brand, p.category, p.image_url
                FROM product_variants v JOIN products p ON p.id = v.product_id
                WHERE p.store_id = ? AND v.variant_sku = ?""", store, variantSku);
    }

    private Map<String, Object> variant(String variantSku) {
        return variant(storeId, variantSku);
    }

    // --- rôles et cloisonnement ---

    @Test
    void authenticationIsRequired() throws Exception {
        var response = anonymous.perform(post("/api/v1" + PATH).contentType(MediaType.APPLICATION_JSON)
                .content("{\"items\":[{\"variantSku\":\"AM90-8\",\"stockQuantity\":9}]}")).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(mapper.readTree(response.getContentAsString()).get("code").asText()).isEqualTo("UNAUTHORIZED");
        assertThat(stockOf(requested)).isEqualTo(2);
    }

    @ParameterizedTest
    @EnumSource(StaffRole.class)
    void onlyManagersImport(StaffRole role) throws Exception {
        Reply reply = postJson(PATH, "{\"items\":[{\"variantSku\":\"AM90-8\",\"stockQuantity\":9}]}",
                as(token(storeId, role)));
        boolean manager = role == StaffRole.MANAGER;
        assertThat(reply.status()).isEqualTo(manager ? 200 : 403);
        assertThat(reply.code()).isEqualTo(manager ? "" : "FORBIDDEN");
        assertThat(stockOf(requested)).isEqualTo(manager ? 9 : 2);
    }

    @Test
    void anotherStoreIsNeverTouched() throws Exception {
        long other = newStore();
        long otherProduct = newProduct(other, "Tote", "MK", "sacs");
        jdbc.update("UPDATE products SET sku = 'TOTE' WHERE id = ?", otherProduct);
        setSku(newVariant(otherProduct, "OS", "Noir", 5, true), "TOTE-OS");
        var before = catalog(other);

        assertCounts(report("STOCK_ONLY", false, stock("TOTE-OS", 1)), true, 0, 0, 0, 1);
        assertCounts(upsert(row("TOTE", "TOTE-OS", "OS", "Noir", 1)), true, 1, 1, 0, 0);

        assertThat(catalog(other)).isEqualTo(before);
        assertThat(events.forStore(other)).isEmpty();
        assertThat(variant("TOTE-OS")).containsEntry("stock_quantity", 1);
    }

    // --- UPSERT ---

    @Test
    void createsAProductOnceForAllItsVariants() throws Exception {
        JsonNode report = upsert(
                row("TOTE", "TOTE-BLK", "OS", "Noir", 12, "locationCode", "B2-04", "imageUrl", "https://cdn.example/t.jpg"),
                row("tote", "TOTE-RED", "OS", "Rouge", 0, "name", "Ignoré", "locationCode", " "),
                row("AUTRE", "AUTRE-BLK", "OS", "Noir", 1));

        assertCounts(report, true, 2, 3, 0, 0);
        assertThat(report.get("mode").asText()).isEqualTo("UPSERT");
        assertThat(report.get("dryRun").asBoolean(true)).isFalse();
        assertThat(variant("TOTE-BLK")).containsEntry("sku", "TOTE").containsEntry("name", "Jet Set Travel Tote")
                .containsEntry("brand", "Michael Kors").containsEntry("category", "Sacs")
                .containsEntry("image_url", "https://cdn.example/t.jpg").containsEntry("size", "OS")
                .containsEntry("color", "Noir").containsEntry("stock_quantity", 12)
                .containsEntry("is_available", true).containsEntry("location_code", "B2-04");
        assertThat(variant("TOTE-RED")).containsEntry("product_id", variant("TOTE-BLK").get("product_id"))
                .containsEntry("is_available", false).containsEntry("location_code", null);
        assertThat(variant("AUTRE-BLK")).containsEntry("image_url", null);
    }

    @Test
    void addsVariantsToAnExistingProductWithoutChangingIt() throws Exception {
        assertCounts(upsert(row("am90", "AM90-9", "9", "Noir", 1)), true, 0, 1, 0, 0);
        assertThat(variant("AM90-9")).containsEntry("product_id", variant("AM90-8").get("product_id"))
                .containsEntry("sku", "AM90").containsEntry("name", "Air Max 90").containsEntry("brand", "Nike");
    }

    @ParameterizedTest
    @CsvSource(nullValues = "null", value = {"null,A-12", "'',A-12", "'  ',A-12", "' Z-9 ',Z-9"})
    void updateKeepsTheLocationUnlessProvided(String location, String expected) throws Exception {
        assertCounts(upsert(stock("am90-8", 7, "locationCode", location)), true, 0, 0, 1, 0);
        assertThat(variant("AM90-8")).containsEntry("stock_quantity", 7).containsEntry("location_code", expected);
    }

    /** Seuls le stock, la disponibilité et l'emplacement d'une variante existante changent. */
    @Test
    void updateIgnoresDescriptiveFields() throws Exception {
        assertCounts(upsert(row("AUTRE", "AM90-8", "44", "Vert", 7)), true, 0, 0, 1, 0);
        assertThat(variant("AM90-8")).containsEntry("sku", "AM90").containsEntry("name", "Air Max 90")
                .containsEntry("size", "8").containsEntry("color", "Noir").containsEntry("stock_quantity", 7);
    }

    @Test
    void availabilityFollowsStock() throws Exception {
        setStock(alternative, 0, false);
        assertCounts(upsert(stock("AM90-8", 0), stock("AM90-85", 4)), true, 0, 0, 2, 0);
        assertThat(availableOf(requested)).isFalse();
        assertThat(availableOf(alternative)).isTrue();
    }

    @ParameterizedTest
    @CsvSource(nullValues = "null", value = {"null", "''", "'  '"})
    void brandAndCategoryHaveDefaults(String blank) throws Exception {
        upsert(row("TOTE", "TOTE-BLK", "OS", "Noir", 1, "brand", blank, "category", blank, "imageUrl", blank));
        assertThat(variant("TOTE-BLK")).containsEntry("brand", "Générique").containsEntry("category", "Général")
                .containsEntry("image_url", null);
    }

    @Test
    void textIsStripped() throws Exception {
        assertCounts(upsert(
                row(" TOTE ", " TOTE-BLK ", " OS ", " Noir ", 1, "name", " Tote ", "brand", " MK ", "category", " Sacs ",
                        "locationCode", " B2 ", "imageUrl", " https://cdn.example/t.jpg "),
                stock(" AM90-8 ", 9)), true, 1, 1, 1, 0);
        assertThat(variant("TOTE-BLK")).containsEntry("sku", "TOTE").containsEntry("size", "OS")
                .containsEntry("color", "Noir").containsEntry("name", "Tote").containsEntry("brand", "MK")
                .containsEntry("category", "Sacs").containsEntry("location_code", "B2")
                .containsEntry("image_url", "https://cdn.example/t.jpg");
        assertThat(stockOf(requested)).isEqualTo(9);
    }

    @Test
    void modeAndDryRunAreOptional() throws Exception {
        for (String options : List.of("", "\"mode\":null,\"dryRun\":null,")) {
            String sku = unique();
            Reply reply = postJson(PATH, "{" + options + "\"items\":["
                    + mapper.writeValueAsString(row(sku, sku, "OS", "Noir", 1)) + "]}");
            assertThat(reply.body().get("mode").asText()).isEqualTo("UPSERT");
            assertThat(reply.body().get("dryRun").asBoolean(true)).isFalse();
            assertCounts(reply.body(), true, 1, 1, 0, 0);
            assertThat(variant(sku)).isNotEmpty();
        }
    }

    // --- STOCK_ONLY ---

    @Test
    void stockOnlyNeverCreates() throws Exception {
        JsonNode report = report("STOCK_ONLY", false,
                stock("AM90-8", 0), row("TOTE", "TOTE-BLK", "OS", "Noir", 1), stock("INCONNU", 1),
                row("AM90", "AM90-9", "9", "Noir", 1));

        assertCounts(report, true, 0, 0, 1, 3);
        assertThat(report.get("mode").asText()).isEqualTo("STOCK_ONLY");
        assertThat(catalog(storeId)).hasSize(3);
        assertThat(stockOf(requested)).isZero();
        assertThat(availableOf(requested)).isFalse();
        assertThat(events.typesForStore(storeId)).containsExactly("INVENTORY_UPDATED");
    }

    // --- dryRun ---

    @Test
    void dryRunCountsWithoutAnyEffect() throws Exception {
        Object[] items = {
            row("TOTE", "TOTE-BLK", "OS", "Noir", 1), row("tote", "TOTE-RED", "OS", "Rouge", 1),
            row("AM90", "AM90-9", "9", "Noir", 1), stock("AM90-8", 0, "locationCode", "Z-9")};
        var before = catalog(storeId);

        JsonNode dryRun = report("UPSERT", true, items);
        assertCounts(dryRun, false, 1, 3, 1, 0);
        assertThat(dryRun.get("dryRun").asBoolean()).isTrue();
        assertCounts(report("STOCK_ONLY", true, items), false, 0, 0, 1, 3);
        assertThat(catalog(storeId)).isEqualTo(before);
        assertThat(events.forStore(storeId)).isEmpty();

        // Le même import, appliqué, donne les compteurs annoncés.
        assertCounts(upsert(items), true, 1, 3, 1, 0);
    }

    @Test
    void dryRunReportsErrors() throws Exception {
        var before = catalog(storeId);
        JsonNode report = report("UPSERT", true, stock("AM90-8", 9), stock("AM90-85", -1));
        assertThat(errors(report)).containsExactly("2 AM90-85 VALIDATION_ERROR");
        assertThat(report.get("applied").asBoolean(true)).isFalse();
        assertThat(catalog(storeId)).isEqualTo(before);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    // --- erreurs de ligne : tout ou rien ---

    @Test
    void duplicateVariantSkus() throws Exception {
        assertRejected("UPSERT", List.of("3 tote-blk DUPLICATE_VARIANT_SKU", "5 TOTE-BLK DUPLICATE_VARIANT_SKU"),
                stock("AM90-8", 9), row("TOTE", "TOTE-BLK", "OS", "Noir", 1), row("TOTE", " tote-blk ", "S", "Noir", 1),
                stock("AM90-85", 9), row("TOTE", "TOTE-BLK", "M", "Noir", 1));
        assertRejected("STOCK_ONLY", List.of("2 am90-8 DUPLICATE_VARIANT_SKU"), stock("AM90-8", 9), stock("am90-8", 9));
    }

    /** utf8mb4_unicode_ci confond aussi les accents : l'erreur est signalée sur la ligne, pas par la base. */
    @Test
    void accentsAreIgnoredLikeInTheDatabase() throws Exception {
        assertRejected("UPSERT", List.of("2 TOTE-DORE DUPLICATE_VARIANT_SKU", "3 TOTE-3 VARIANT_CONFLICT"),
                row("TOTE", "TOTE-DORÉ", "OS", "Doré", 1), row("TOTE", "TOTE-DORE", "S", "Noir", 1),
                row("TOTE", "TOTE-3", "OS", "DORE", 1));
    }

    @Test
    void invalidStock() throws Exception {
        assertRejected("UPSERT", List.of("2 AM90-85 VALIDATION_ERROR", "3 TOTE-BLK VALIDATION_ERROR"),
                stock("AM90-8", 9), stock("AM90-85", -1), row("TOTE", "TOTE-BLK", "OS", "Noir", null),
                row("TOTE", "TOTE-RED", "OS", "Rouge", 1));
        assertRejected("STOCK_ONLY", List.of("1 INCONNU VALIDATION_ERROR"), stock("INCONNU", -1), stock("AM90-8", 9));
    }

    @Test
    void sizeAndColorConflicts() throws Exception {
        assertRejected("UPSERT", List.of("2 AM90-NEW VARIANT_CONFLICT", "4 TOTE-2 VARIANT_CONFLICT"),
                stock("AM90-85", 9), row("AM90", "AM90-NEW", "8", "NOIR", 1), row("TOTE", "TOTE-1", "OS", "Noir", 1),
                row("tote", "TOTE-2", "os", "noir", 1), row("AUTRE", "AUTRE-1", "OS", "Noir", 1));
        // Même couple, ajouté plus haut à un produit déjà en base.
        assertRejected("UPSERT", List.of("2 AM90-9B VARIANT_CONFLICT"),
                row("AM90", "AM90-9A", "9", "Noir", 1), row("AM90", "AM90-9B", "9", "Noir", 1));
    }

    @ParameterizedTest
    @CsvSource({"variantSku,80", "sku,64", "name,180", "size,32", "color,64"})
    void requiredFields(String field, int max) throws Exception {
        for (String value : Arrays.asList(null, "", "  ", "x".repeat(max + 1))) {
            // Un variantSku vide est signalé comme absent.
            String reported = !field.equals("variantSku") ? "TOTE-BLK"
                    : value == null || value.isBlank() ? "null" : value;
            assertRejected("UPSERT", List.of("2 " + reported + " VALIDATION_ERROR"),
                    stock("AM90-8", 9), row("TOTE", "TOTE-BLK", "OS", "Noir", 1, field, value),
                    row("TOTE", "TOTE-RED", "S", "Rouge", 1));
        }
        assertThat(upsert(row("TOTE", "TOTE-BLK", "OS", "Noir", 1, field, "x".repeat(max))).get("applied").asBoolean())
                .isTrue();
    }

    /** Contrôlés sur toutes les lignes, même quand le champ ne sert pas (variante existante, STOCK_ONLY). */
    @ParameterizedTest
    @CsvSource({"locationCode,32", "imageUrl,512", "brand,120", "category,80"})
    void optionalFieldLengths(String field, int max) throws Exception {
        String tooLong = "x".repeat(max + 1);
        assertRejected("UPSERT", List.of("1 AM90-8 VALIDATION_ERROR", "2 TOTE-BLK VALIDATION_ERROR"),
                stock("AM90-8", 9, field, tooLong), row("TOTE", "TOTE-BLK", "OS", "Noir", 1, field, tooLong));
        assertRejected("STOCK_ONLY", List.of("1 INCONNU VALIDATION_ERROR"), stock("INCONNU", 9, field, tooLong));
        assertThat(upsert(row("TOTE", "TOTE-BLK", "OS", "Noir", 1, field, "x".repeat(max))).get("applied").asBoolean())
                .isTrue();
    }

    @Test
    void everyErrorOfARowIsReported() throws Exception {
        assertRejected("UPSERT",
                List.of("1 null VALIDATION_ERROR", "3 AM90-8 VALIDATION_ERROR", "3 AM90-8 DUPLICATE_VARIANT_SKU"),
                null, stock("AM90-8", 1), stock("AM90-8", -1));
        String message = report("UPSERT", false, Map.of("variantSku", "X")).get("errors").get(0).get("message").asText();
        assertThat(message).contains("stockQuantity", "sku", "name", "size", "color");
    }

    // --- diffusion ---

    @Test
    void everyWrittenVariantIsBroadcastInRowOrder() throws Exception {
        upsert(row("TOTE", "TOTE-BLK", "OS", "Noir", 1), stock("AM90-8", 0), row("AM90", "AM90-9", "9", "Noir", 3));

        List<Recorded> sent = events.forStore(storeId);
        assertThat(sent).extracting(Recorded::type).containsOnly("INVENTORY_UPDATED");
        assertThat(sent).extracting(Recorded::destination).containsOnly("/topic/stores/" + storeId + "/inventory");
        assertThat(sent).extracting(e -> e.body().get("payload").get("variantSku").asText())
                .containsExactly("TOTE-BLK", "AM90-8", "AM90-9");
        JsonNode updated = sent.get(1).body().get("payload");
        assertThat(updated).hasSize(9);
        assertThat(updated.get("id").asLong()).isEqualTo(requested);
        assertThat(updated.get("stockQuantity").asInt(-1)).isZero();
        assertThat(updated.get("isAvailable").asBoolean(true)).isFalse();
    }

    @Test
    void eventsWaitForTheCommitAndAreDroppedOnRollback() {
        for (boolean rollback : List.of(true, false)) {
            tx.executeWithoutResult(status -> {
                try {
                    assertThat(upsert(stock("AM90-8", 9)).get("applied").asBoolean()).isTrue();
                } catch (Exception e) {
                    throw new AssertionError(e);
                }
                assertThat(events.forStore(storeId)).isEmpty();
                if (rollback) {
                    status.setRollbackOnly();
                }
            });
            assertThat(stockOf(requested)).isEqualTo(rollback ? 2 : 9);
            assertThat(events.forStore(storeId)).hasSize(rollback ? 0 : 1);
        }
    }

    // --- limites globales ---

    @ParameterizedTest
    @ValueSource(strings = {"", "null", "[]", "{}", "{\"items\":null}", "{\"items\":[]}", "{\"items\":{}}",
        "{\"mode\":\"REPLACE\",\"items\":[ROW]}", "{\"mode\":\"upsert\",\"items\":[ROW]}",
        "{\"mode\":\"\",\"items\":[ROW]}", "{\"mode\":0,\"items\":[ROW]}", "{\"dryRun\":\"oui\",\"items\":[ROW]}",
        "{\"items\":[ROW,{\"variantSku\":\"X\",\"stockQuantity\":\"abc\"}]}",
        "{\"items\":[ROW,{\"variantSku\":\"X\",\"stockQuantity\":1.5}]}"})
    void invalidRequests(String json) throws Exception {
        assertInvalid(postJson(PATH, json.replace("ROW", "{\"variantSku\":\"AM90-8\",\"stockQuantity\":9}")));
    }

    @Test
    void missingBody() throws Exception {
        assertInvalid(postJson(PATH, null));
    }

    private void assertInvalid(Reply reply) {
        assertThat(reply.status()).isEqualTo(400);
        assertThat(reply.code()).isEqualTo("VALIDATION_ERROR");
        assertThat(reply.body()).hasSize(3);
        assertThat(reply.body().get("message").asText()).isNotBlank();
        assertThat(stockOf(requested)).isEqualTo(2);
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void atMost2000Rows() throws Exception {
        List<Map<String, Object>> rows = IntStream.rangeClosed(1, 2001)
                .mapToObj(i -> row("P" + i / 10, "V" + i, "T" + i, "Noir", i)).toList();
        assertInvalid(send("UPSERT", false, rows));
        assertThat(catalog(storeId)).hasSize(3);

        assertCounts(upsert(rows.subList(0, 2000).toArray()), true, 201, 2000, 0, 0);
        assertThat(events.forStore(storeId)).hasSize(2000);
    }
}
