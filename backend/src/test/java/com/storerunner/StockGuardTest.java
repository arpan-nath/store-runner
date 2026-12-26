package com.storerunner;

import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.domain.TicketStatus;
import com.storerunner.support.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** Garde-fou stock et appartenance magasin (§2.1). */
class StockGuardTest extends IntegrationTest {

    @ParameterizedTest
    @CsvSource({"0,false", "0,true", "5,false"})
    void createIsBlockedWhenVariantIsNotRequestable(int stock, boolean available) throws Exception {
        setStock(requested, stock, available);

        Reply reply = createTicket(storeId, requested);

        assertThat(reply.status()).isEqualTo(409);
        assertThat(reply.code()).isEqualTo("VARIANT_OUT_OF_STOCK");
        assertThat(ticketCount()).isZero();
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"0,false", "0,true", "5,false"})
    void proposeIsBlockedWhenAlternativeIsNotRequestable(int stock, boolean available) throws Exception {
        long ticket = ticketIn(TicketStatus.PENDING);
        setStock(alternative, stock, available);

        Reply reply = action(ticket, "propose-alternative", propose(alternative));

        assertThat(reply.status()).isEqualTo(409);
        assertThat(reply.code()).isEqualTo("VARIANT_OUT_OF_STOCK");
        assertThat(statusOf(ticket)).isEqualTo("PENDING");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"0,false", "0,true", "5,false"})
    void acceptIsBlockedAndTicketStaysProposed(int stock, boolean available) throws Exception {
        long ticket = ticketIn(TicketStatus.ALTERNATIVE_PROPOSED);
        setStock(alternative, stock, available);

        Reply reply = action(ticket, "alternative-response", accepted(true));

        assertThat(reply.status()).isEqualTo(409);
        assertThat(reply.code()).isEqualTo("VARIANT_OUT_OF_STOCK");
        assertThat(statusOf(ticket)).isEqualTo("ALTERNATIVE_PROPOSED");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void declineDoesNotRequireStock() throws Exception {
        long ticket = ticketIn(TicketStatus.ALTERNATIVE_PROPOSED);
        setStock(alternative, 0, false);

        Reply reply = action(ticket, "alternative-response", accepted(false));

        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().get("alternativeVariantId").asLong()).isEqualTo(alternative);
    }

    @Test
    void creationNeitherReservesNorDecrementsStock() throws Exception {
        setStock(requested, 1, true);
        assertThat(createTicket(storeId, requested).status()).isEqualTo(201);
        assertThat(createTicket(storeId, requested).status()).isEqualTo(201);
        assertThat(stockOf(requested)).isEqualTo(1);
    }

    @Test
    void variantOfAnotherStoreIsNotFoundOnCreate() throws Exception {
        long foreign = newVariant(newProduct(newStore(), "Samba", "Adidas", "chaussures"), "8", "Noir", 5, true);

        Reply reply = createTicket(storeId, foreign);

        assertThat(reply.status()).isEqualTo(404);
        assertThat(reply.code()).isEqualTo("VARIANT_NOT_FOUND");
        assertThat(ticketCount()).isZero();
    }

    @Test
    void variantOfAnotherStoreIsNotFoundOnPropose() throws Exception {
        long foreign = newVariant(newProduct(newStore(), "Samba", "Adidas", "chaussures"), "8", "Noir", 5, true);
        long ticket = ticketIn(TicketStatus.PENDING);

        Reply reply = action(ticket, "propose-alternative", propose(foreign));

        assertThat(reply.status()).isEqualTo(404);
        assertThat(reply.code()).isEqualTo("VARIANT_NOT_FOUND");
    }

    @Test
    void alternativeMustBeAnotherVariantOfTheSameProduct() throws Exception {
        long otherProduct = newVariant(newProduct(storeId, "Samba", "Adidas", "chaussures"), "8", "Noir", 5, true);
        long ticket = ticketIn(TicketStatus.PENDING);

        for (long invalid : new long[] {otherProduct, requested}) {
            Reply reply = action(ticket, "propose-alternative", propose(invalid));
            assertThat(reply.status()).isEqualTo(409);
            assertThat(reply.code()).isEqualTo("ALTERNATIVE_INVALID");
        }
        assertThat(statusOf(ticket)).isEqualTo("PENDING");
    }
}
