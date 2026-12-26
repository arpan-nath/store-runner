package com.storerunner;

import static com.storerunner.domain.TicketStatus.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doThrow;

import com.storerunner.domain.TicketStatus;
import com.storerunner.support.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/** Effet de bord atomique de /out-of-stock (§2.2). */
class OutOfStockTest extends IntegrationTest {

    @ParameterizedTest
    @EnumSource(value = TicketStatus.class, names = {"PENDING", "ALTERNATIVE_DECLINED", "ALTERNATIVE_ACCEPTED"})
    void zeroesTheVariantMatchingThePreviousStatus(TicketStatus from) throws Exception {
        long ticket = ticketIn(from);
        long target = from == ALTERNATIVE_ACCEPTED ? alternative : requested;
        long untouched = from == ALTERNATIVE_ACCEPTED ? requested : alternative;
        int untouchedStock = stockOf(untouched);

        Reply reply = action(ticket, "out-of-stock", runner("Alex"));

        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().at("/ticket/status").asText()).isEqualTo("OUT_OF_STOCK");
        assertThat(reply.body().at("/ticket/runnerName").asText()).isEqualTo("Alex");
        assertThat(reply.body().at("/variant/id").asLong()).isEqualTo(target);
        assertThat(reply.body().at("/variant/stockQuantity").asInt(-1)).isZero();
        assertThat(reply.body().at("/variant/isAvailable").asBoolean(true)).isFalse();
        assertThat(stockOf(target)).isZero();
        assertThat(availableOf(target)).isFalse();
        assertThat(stockOf(untouched)).isEqualTo(untouchedStock);
        assertThat(availableOf(untouched)).isTrue();

        // Le rejeu doit désigner la même variante.
        assertThat(action(ticket, "out-of-stock", runner("Alex")).body()).isEqualTo(reply.body());
    }

    @Test
    void publishesTicketThenInventory() throws Exception {
        long ticket = ticketIn(PENDING);

        action(ticket, "out-of-stock", runner("Alex"));

        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED", "INVENTORY_UPDATED");
        var published = events.forStore(storeId);
        assertThat(published.get(0).destination()).isEqualTo("/topic/stores/" + storeId + "/tickets");
        assertThat(published.get(0).body().at("/payload/requestedVariant/stockQuantity").asInt(-1)).isZero();
        assertThat(published.get(1).destination()).isEqualTo("/topic/stores/" + storeId + "/inventory");
        assertThat(published.get(1).body().at("/payload/isAvailable").asBoolean(true)).isFalse();
    }

    @Test
    void siblingsStayOpenAndCanBeResolvedInTurn() throws Exception {
        long first = ticketIn(PENDING);
        long sibling = ticketIn(PENDING);

        action(first, "out-of-stock", runner("Alex"));

        assertThat(statusOf(sibling)).isEqualTo("PENDING");
        assertThat(createTicket(storeId, requested).code()).isEqualTo("VARIANT_OUT_OF_STOCK");
        assertThat(action(sibling, "out-of-stock", runner("Sam")).status()).isEqualTo(200);
        assertThat(stockOf(requested)).isZero();
    }

    @Test
    void failureRollsBackTicketVariantAndEvents() throws Exception {
        long ticket = ticketIn(PENDING);
        // Échoue après les deux écritures et après l'enregistrement de TICKET_UPDATED.
        doThrow(new IllegalStateException("panne simulée")).when(publisher).inventoryUpdated(anyLong(), any());

        Reply reply = action(ticket, "out-of-stock", runner("Alex"));

        assertThat(reply.status()).isEqualTo(500);
        assertThat(reply.code()).isEqualTo("INTERNAL_ERROR");
        assertThat(reply.body().get("message").asText()).doesNotContain("panne simulée");
        assertThat(statusOf(ticket)).isEqualTo("PENDING");
        assertThat(stockOf(requested)).isEqualTo(2);
        assertThat(availableOf(requested)).isTrue();
        assertThat(events.forStore(storeId)).isEmpty();
    }
}
