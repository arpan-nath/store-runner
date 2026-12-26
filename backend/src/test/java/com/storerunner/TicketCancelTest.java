package com.storerunner;

import static com.storerunner.domain.TicketStatus.CANCELLED;
import static com.storerunner.domain.TicketStatus.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.storerunner.domain.TicketStatus;
import com.storerunner.support.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;

/** Annulation 1 tap : PENDING vers CANCELLED (§3, §4.13). */
class TicketCancelTest extends IntegrationTest {

    private final ExecutorService pool = Executors.newFixedThreadPool(2);

    @AfterEach
    void stopPool() {
        pool.shutdownNow();
    }

    /** {@code null} : ni corps ni Content-Type. {@code ""} : Content-Type JSON sans corps. */
    @ParameterizedTest(name = "corps [{0}]")
    @NullSource
    @ValueSource(strings = {"", "{}", "{\"associateName\":null}", "{\"associateName\":\"Lina\"}"})
    void cancelsAPendingTicketWhateverTheOptionalBody(String json) throws Exception {
        JsonNode created = createTicket(storeId, requested).body();
        long ticket = created.get("id").asLong();
        events.clear();

        Reply reply = action(ticket, "cancel", json);

        assertThat(reply.status()).isEqualTo(200);
        JsonNode body = reply.body();
        assertThat(body.get("status").asText()).isEqualTo("CANCELLED");
        assertThat(body.get("resolvedAt").asText()).isEqualTo(body.get("updatedAt").asText());
        assertThat(Duration.between(Instant.parse(body.get("resolvedAt").asText()), Instant.now()).abs())
                .isLessThan(Duration.ofMinutes(1));
        assertThat(body.get("associateName").asText()).isEqualTo("Camille");
        assertThat(body.get("runnerName").isNull()).isTrue();
        assertThat(body.get("requestedVariant")).isEqualTo(created.get("requestedVariant"));
        assertThat(statusOf(ticket)).isEqualTo("CANCELLED");
        assertThat(stockOf(requested)).isEqualTo(2);

        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
        assertThat(events.forStore(storeId).getFirst().destination())
                .isEqualTo("/topic/stores/" + storeId + "/tickets");
        assertThat(events.forStore(storeId).getFirst().body().get("payload")).isEqualTo(body);
    }

    @Test
    void cancelledTicketLeavesTheActiveQueue() throws Exception {
        long ticket = ticketIn(PENDING);
        action(ticket, "cancel", null);
        mvc.perform(get("/api/v1/tickets?storeId=" + storeId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void replayReturnsTheCurrentTicketWithoutSecondEvent() throws Exception {
        long ticket = ticketIn(PENDING);
        Reply first = action(ticket, "cancel", null);

        Reply second = action(ticket, "cancel", "{\"associateName\":\"Lina\"}");

        assertThat(second.status()).isEqualTo(200);
        assertThat(second.body()).isEqualTo(first.body());
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
    }

    @ParameterizedTest(name = "depuis {0}")
    @EnumSource(value = TicketStatus.class, mode = EnumSource.Mode.EXCLUDE, names = {"PENDING", "CANCELLED"})
    void anyOtherStatusIsAConflict(TicketStatus from) throws Exception {
        long ticket = ticketIn(from);

        Reply reply = action(ticket, "cancel", null);

        assertThat(reply.status()).isEqualTo(409);
        assertThat(reply.code()).isEqualTo("TICKET_CONFLICT");
        assertThat(statusOf(ticket)).isEqualTo(from.name());
        assertThat(events.forStore(storeId)).isEmpty();
    }

    @Test
    void unknownTicket() throws Exception {
        Reply reply = action(999999999, "cancel", null);
        assertThat(reply.status()).isEqualTo(404);
        assertThat(reply.code()).isEqualTo("TICKET_NOT_FOUND");
    }

    @Test
    void associateNameLengthIsValidated() throws Exception {
        long ticket = ticketIn(PENDING);

        Reply tooLong = action(ticket, "cancel", "{\"associateName\":\"" + "x".repeat(81) + "\"}");

        assertThat(tooLong.status()).isEqualTo(400);
        assertThat(tooLong.code()).isEqualTo("VALIDATION_ERROR");
        assertThat(statusOf(ticket)).isEqualTo("PENDING");
        mvc.perform(post("/api/v1/tickets/" + ticket + "/cancel").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"associateName\":\"" + "x".repeat(80) + "\"}"))
                .andExpect(status().isOk());
    }

    // --- post-commit ---

    @Test
    void eventIsPublishedOnlyAfterCommit() {
        long ticket = ticketIn(PENDING);

        tx.executeWithoutResult(status -> {
            assertThat(call(() -> action(ticket, "cancel", null)).status()).isEqualTo(200);
            assertThat(events.forStore(storeId)).isEmpty();
        });

        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
    }

    @Test
    void nothingIsPublishedOnRollback() {
        long ticket = ticketIn(PENDING);

        tx.executeWithoutResult(status -> {
            assertThat(call(() -> action(ticket, "cancel", null)).status()).isEqualTo(200);
            status.setRollbackOnly();
        });

        assertThat(statusOf(ticket)).isEqualTo("PENDING");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    // --- concurrence ---

    @RepeatedTest(15)
    void cancelVersusFoundHasExactlyOneWinner() throws Exception {
        long ticket = ticketIn(PENDING);
        CyclicBarrier start = new CyclicBarrier(2);

        Future<Reply> cancelling = pool.submit(() -> {
            start.await(5, TimeUnit.SECONDS);
            return action(ticket, "cancel", null);
        });
        Future<Reply> finding = pool.submit(() -> {
            start.await(5, TimeUnit.SECONDS);
            return action(ticket, "found", runner("Alex"));
        });
        Reply cancel = cancelling.get(20, TimeUnit.SECONDS);
        Reply found = finding.get(20, TimeUnit.SECONDS);

        assertThat(List.of(cancel.status(), found.status())).containsExactlyInAnyOrder(200, 409);
        if (cancel.status() == 200) {
            assertThat(found.code()).isEqualTo("TICKET_ALREADY_RESOLVED");
            assertThat(statusOf(ticket)).isEqualTo("CANCELLED");
        } else {
            assertThat(cancel.code()).isEqualTo("TICKET_CONFLICT");
            assertThat(statusOf(ticket)).isEqualTo("FOUND");
        }
        assertThat(events.typesForStore(storeId)).containsExactly("TICKET_UPDATED");
    }

    /** Entrelacement forcé : /cancel a lu PENDING, attend le verrou, puis relit l'état committé (updated == 0). */
    @Test
    void loserOfTheConditionalUpdateRereadsCommittedState() throws Exception {
        long taken = ticketIn(PENDING);
        long cancelled = ticketIn(PENDING);

        Reply conflict = whileCommitting(taken, TicketStatus.FOUND);
        assertThat(conflict.status()).isEqualTo(409);
        assertThat(conflict.code()).isEqualTo("TICKET_CONFLICT");

        Reply replay = whileCommitting(cancelled, CANCELLED);
        assertThat(replay.status()).isEqualTo(200);
        assertThat(replay.body().get("status").asText()).isEqualTo("CANCELLED");
        assertThat(events.forStore(storeId)).isEmpty();
    }

    private Reply whileCommitting(long ticket, TicketStatus winner) throws Exception {
        Future<Reply> blocked = tx.execute(status -> {
            jdbc.update("UPDATE tickets SET status = ? WHERE id = ?", winner.name(), ticket);
            Future<Reply> future = pool.submit(() -> action(ticket, "cancel", null));
            assertThatThrownBy(() -> future.get(400, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            return future;
        });
        return blocked.get(20, TimeUnit.SECONDS);
    }

    private static <T> T call(Callable<T> callable) {
        try {
            return callable.call();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }
}
