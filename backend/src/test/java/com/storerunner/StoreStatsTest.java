package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.StaffRole;
import com.storerunner.domain.TicketStatus;
import com.storerunner.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/**
 * Statistiques KDS du jour (§4.17). Horloge figée peu après minuit UTC : à cet instant, la date locale
 * est encore la veille en Amérique du Nord, et les tests ne dépendent pas de l'heure d'exécution.
 */
class StoreStatsTest extends IntegrationTest {

    private static final String TODAY = "2026-12-26 ";

    @TestBean private Clock clock;

    private int nextNumber = 1;

    static Clock clock() {
        return Clock.fixed(Instant.parse("2026-12-26T02:20:00Z"), ZoneOffset.UTC);
    }

    private JsonNode stats(long store) throws Exception {
        return stats(store, request -> request);
    }

    private JsonNode stats(long store, RequestPostProcessor auth) throws Exception {
        var response = mvc.perform(get("/api/v1/stores/" + store + "/stats/today").with(auth))
                .andExpect(status().isOk()).andReturn().getResponse();
        return mapper.readTree(response.getContentAsString(StandardCharsets.UTF_8));
    }

    private void ticket(long store, long variant, TicketStatus status, String createdAt, String resolvedAt) {
        jdbc.update("""
                INSERT INTO tickets (store_id, ticket_number, requested_variant_id, associate_name, zone_label,
                                     status, created_at, updated_at, resolved_at)
                VALUES (?, ?, ?, 'Camille', 'Femme', ?, ?, ?, ?)""",
                store, nextNumber++, variant, status.name(), createdAt, createdAt, resolvedAt);
    }

    private void today(TicketStatus status, int count) {
        for (int i = 0; i < count; i++) {
            ticket(storeId, requested, status, TODAY + "01:00:00.000", null);
        }
    }

    private void outOfStock(long variant, int count) {
        for (int i = 0; i < count; i++) {
            ticket(storeId, variant, TicketStatus.OUT_OF_STOCK, TODAY + "01:00:00.000", null);
        }
    }

    @Test
    void noTicketToday() throws Exception {
        JsonNode body = stats(storeId);

        List<String> fields = new ArrayList<>();
        body.fieldNames().forEachRemaining(fields::add);
        assertThat(fields).containsExactly("storeId", "date", "totalTickets", "activeTickets", "foundCount",
                "completedCount", "outOfStockCount", "alternativeProposedCount", "alternativeAcceptedCount",
                "cancelledCount", "avgResponseSeconds", "outOfStockRate", "topOutOfStockVariants");
        assertThat(body.get("storeId").asLong()).isEqualTo(storeId);
        assertThat(body.get("date").asText()).isEqualTo("2026-12-26");
        assertThat(body.get("totalTickets").asInt()).isZero();
        assertThat(body.get("activeTickets").asInt()).isZero();
        assertThat(body.get("avgResponseSeconds").isNull()).isTrue();
        assertThat(body.get("outOfStockRate").isNumber()).isTrue();
        assertThat(body.get("outOfStockRate").asDouble()).isZero();
        assertThat(body.get("topOutOfStockVariants").isArray()).isTrue();
        assertThat(body.get("topOutOfStockVariants")).isEmpty();
    }

    @Test
    void countsTicketsByCurrentStatus() throws Exception {
        today(TicketStatus.PENDING, 1);
        today(TicketStatus.FOUND, 2);
        today(TicketStatus.OUT_OF_STOCK, 3);
        today(TicketStatus.ALTERNATIVE_PROPOSED, 4);
        today(TicketStatus.ALTERNATIVE_ACCEPTED, 5);
        today(TicketStatus.ALTERNATIVE_DECLINED, 6);
        today(TicketStatus.COMPLETED, 7);
        today(TicketStatus.CANCELLED, 8);

        JsonNode body = stats(storeId);

        assertThat(body.get("totalTickets").asInt()).isEqualTo(36);
        assertThat(body.get("activeTickets").asInt()).isEqualTo(1 + 2 + 4 + 5 + 6);
        assertThat(body.get("foundCount").asInt()).isEqualTo(2);
        assertThat(body.get("outOfStockCount").asInt()).isEqualTo(3);
        assertThat(body.get("alternativeProposedCount").asInt()).isEqualTo(4);
        assertThat(body.get("alternativeAcceptedCount").asInt()).isEqualTo(5);
        assertThat(body.get("completedCount").asInt()).isEqualTo(7);
        assertThat(body.get("cancelledCount").asInt()).isEqualTo(8);
        // 3 / 36 = 0,08333...
        assertThat(body.get("outOfStockRate").asDouble()).isEqualTo(0.083);
        assertThat(body.get("avgResponseSeconds").isNull()).isTrue();
    }

    @Test
    void outOfStockRateIsRoundedHalfUpToThreeDecimals() throws Exception {
        today(TicketStatus.OUT_OF_STOCK, 1);
        assertThat(stats(storeId).get("outOfStockRate").asDouble()).isEqualTo(1.0);
        today(TicketStatus.PENDING, 5);
        assertThat(stats(storeId).get("outOfStockRate").asDouble()).isEqualTo(0.167);
        today(TicketStatus.PENDING, 10);
        // 1 / 16 = 0,0625
        assertThat(stats(storeId).get("outOfStockRate").asDouble()).isEqualTo(0.063);
    }

    @Test
    void averageResponseOnlyUsesResolvedTickets() throws Exception {
        ticket(storeId, requested, TicketStatus.COMPLETED, TODAY + "01:00:00.000", TODAY + "01:00:30.000");
        ticket(storeId, requested, TicketStatus.CANCELLED, TODAY + "01:00:00.000", TODAY + "01:01:07.100");
        today(TicketStatus.PENDING, 3);
        // (30 + 67,1) / 2 = 48,55
        assertThat(stats(storeId).get("avgResponseSeconds").asDouble()).isEqualTo(48.6);
    }

    @Test
    void topVariantsAreLimitedToFiveByCountThenId() throws Exception {
        List<Long> variants = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            variants.add(newVariant(productId, "T" + i, "Noir", 0, false));
        }
        int[] counts = {1, 2, 1, 3, 2, 1, 1};
        for (int i = 0; i < counts.length; i++) {
            outOfStock(variants.get(i), counts[i]);
        }
        // Les autres statuts ne comptent pas.
        today(TicketStatus.PENDING, 9);

        JsonNode top = stats(storeId).get("topOutOfStockVariants");

        List<Long> ids = new ArrayList<>();
        List<Integer> topCounts = new ArrayList<>();
        top.forEach(v -> {
            ids.add(v.get("variantId").asLong());
            topCounts.add(v.get("count").asInt());
        });
        assertThat(ids).containsExactly(
                variants.get(3), variants.get(1), variants.get(4), variants.get(0), variants.get(2));
        assertThat(topCounts).containsExactly(3, 2, 2, 1, 1);

        List<String> fields = new ArrayList<>();
        top.get(0).fieldNames().forEachRemaining(fields::add);
        assertThat(fields).containsExactly("variantId", "productName", "size", "color", "variantSku", "count");
        assertThat(top.get(0).get("productName").asText()).isEqualTo("Air Max 90");
        assertThat(top.get(0).get("size").asText()).isEqualTo("T3");
        assertThat(top.get(0).get("color").asText()).isEqualTo("Noir");
        assertThat(top.get(0).get("variantSku").asText()).isEqualTo(jdbc.queryForObject(
                "SELECT variant_sku FROM product_variants WHERE id = ?", String.class, variants.get(3)));
    }

    @Test
    void otherStoresAreIgnored() throws Exception {
        long otherStore = newStore();
        long otherVariant = newVariant(newProduct(otherStore, "Samba", "Adidas", "chaussures"), "8", "Noir", 1, true);
        ticket(otherStore, otherVariant, TicketStatus.OUT_OF_STOCK, TODAY + "01:00:00.000", TODAY + "01:00:10.000");
        today(TicketStatus.PENDING, 1);

        JsonNode mine = stats(storeId);
        assertThat(mine.get("totalTickets").asInt()).isEqualTo(1);
        assertThat(mine.get("outOfStockCount").asInt()).isZero();
        assertThat(mine.get("avgResponseSeconds").isNull()).isTrue();
        assertThat(mine.get("topOutOfStockVariants")).isEmpty();
        assertThat(stats(otherStore, as(token(otherStore, StaffRole.MANAGER))).get("totalTickets").asInt())
                .isEqualTo(1);
    }

    /** Journée UTC semi-ouverte : [00:00:00.000, lendemain 00:00:00.000[. */
    @Test
    void onlyTicketsCreatedDuringTheUtcDayCount() throws Exception {
        ticket(storeId, requested, TicketStatus.OUT_OF_STOCK, "2026-12-25 23:59:59.999", TODAY + "00:10:00.000");
        ticket(storeId, requested, TicketStatus.FOUND, TODAY + "00:00:00.000", null);
        ticket(storeId, requested, TicketStatus.COMPLETED, TODAY + "23:59:59.999", "2026-12-27 00:00:01.999");
        ticket(storeId, requested, TicketStatus.OUT_OF_STOCK, "2026-12-27 00:00:00.000", null);

        JsonNode body = stats(storeId);

        assertThat(body.get("totalTickets").asInt()).isEqualTo(2);
        assertThat(body.get("foundCount").asInt()).isEqualTo(1);
        assertThat(body.get("completedCount").asInt()).isEqualTo(1);
        assertThat(body.get("outOfStockCount").asInt()).isZero();
        assertThat(body.get("avgResponseSeconds").asDouble()).isEqualTo(2.0);
        assertThat(body.get("topOutOfStockVariants")).isEmpty();
    }

    @Test
    void ticketsGoingThroughTheApiAreCounted() throws Exception {
        long cancelled = createTicket(storeId, requested).body().get("id").asLong();
        long missing = createTicket(storeId, requested).body().get("id").asLong();
        action(cancelled, "cancel", null);
        action(missing, "out-of-stock", runner("Alex"));

        JsonNode body = stats(storeId);

        assertThat(body.get("totalTickets").asInt()).isEqualTo(2);
        assertThat(body.get("cancelledCount").asInt()).isEqualTo(1);
        assertThat(body.at("/topOutOfStockVariants/0/variantId").asLong()).isEqualTo(requested);
    }

    @Test
    void errors() throws Exception {
        mvc.perform(get("/api/v1/stores/999999999/stats/today"))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("STORE_NOT_FOUND"));
        mvc.perform(get("/api/v1/stores/abc/stats/today"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
    }
}
