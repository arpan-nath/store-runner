package com.storerunner;

import static com.storerunner.domain.TicketStatus.*;
import static org.assertj.core.api.Assertions.assertThat;

import com.storerunner.domain.TicketStatus;
import com.storerunner.support.IntegrationTest;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** Machine à états vue par HTTP : chaque action depuis chaque statut (§3). */
class TicketTransitionTest extends IntegrationTest {

    enum Call {
        FOUND("found", TicketStatus.FOUND, PENDING, ALTERNATIVE_ACCEPTED, ALTERNATIVE_DECLINED),
        OUT_OF_STOCK("out-of-stock", TicketStatus.OUT_OF_STOCK, PENDING, ALTERNATIVE_ACCEPTED, ALTERNATIVE_DECLINED),
        PROPOSE("propose-alternative", ALTERNATIVE_PROPOSED, PENDING, ALTERNATIVE_DECLINED),
        ACCEPT("alternative-response", ALTERNATIVE_ACCEPTED, ALTERNATIVE_PROPOSED),
        DECLINE("alternative-response", ALTERNATIVE_DECLINED, ALTERNATIVE_PROPOSED),
        COMPLETE("complete", COMPLETED, TicketStatus.FOUND);

        final String path;
        final TicketStatus target;
        final Set<TicketStatus> from;

        Call(String path, TicketStatus target, TicketStatus first, TicketStatus... rest) {
            this.path = path;
            this.target = target;
            this.from = EnumSet.of(first, rest);
        }
    }

    static Stream<Arguments> matrix() {
        return Arrays.stream(Call.values())
                .flatMap(call -> Arrays.stream(TicketStatus.values()).map(status -> Arguments.of(call, status)));
    }

    private String body(Call call) {
        return switch (call) {
            case FOUND, OUT_OF_STOCK -> runner("Alex");
            case PROPOSE -> propose(alternative);
            case ACCEPT -> accepted(true);
            case DECLINE -> accepted(false);
            case COMPLETE -> null;
        };
    }

    @ParameterizedTest(name = "{0} depuis {1}")
    @MethodSource("matrix")
    void everyActionFromEveryStatus(Call call, TicketStatus from) throws Exception {
        long ticket = ticketIn(from);

        Reply reply = action(ticket, call.path, body(call));

        if (call.from.contains(from)) {
            assertThat(reply.status()).isEqualTo(200);
            assertThat(ticketNode(call, reply).get("status").asText()).isEqualTo(call.target.name());
            assertThat(statusOf(ticket)).isEqualTo(call.target.name());
            boolean resolved = call.target == TicketStatus.OUT_OF_STOCK || call.target == COMPLETED;
            assertThat(ticketNode(call, reply).get("resolvedAt").isNull()).isEqualTo(!resolved);
            assertThat(events.forStore(storeId)).isNotEmpty();
        } else if (from == call.target) {
            assertThat(reply.status()).isEqualTo(200);
            assertThat(ticketNode(call, reply).get("status").asText()).isEqualTo(call.target.name());
            assertThat(events.forStore(storeId)).isEmpty();
        } else {
            boolean terminal = EnumSet.of(TicketStatus.OUT_OF_STOCK, COMPLETED, CANCELLED).contains(from);
            assertThat(reply.status()).isEqualTo(409);
            assertThat(reply.code()).isEqualTo(terminal ? "TICKET_ALREADY_RESOLVED" : "INVALID_TICKET_TRANSITION");
            assertThat(statusOf(ticket)).isEqualTo(from.name());
            assertThat(events.forStore(storeId)).isEmpty();
        }
    }

    private static com.fasterxml.jackson.databind.JsonNode ticketNode(Call call, Reply reply) {
        return call == Call.OUT_OF_STOCK ? reply.body().get("ticket") : reply.body();
    }

    @ParameterizedTest(name = "rejeu de {0}")
    @MethodSource("replays")
    void replayReturnsCurrentTicketWithoutSecondEvent(Call call) throws Exception {
        long ticket = ticketIn(call.from.iterator().next());
        Reply first = action(ticket, call.path, body(call));
        int eventsAfterFirst = events.forStore(storeId).size();

        Reply second = action(ticket, call.path, body(call));

        assertThat(second.status()).isEqualTo(200);
        assertThat(second.body()).isEqualTo(first.body());
        assertThat(events.forStore(storeId)).hasSize(eventsAfterFirst);
    }

    static Stream<Call> replays() {
        return Arrays.stream(Call.values());
    }

    @Test
    void replayedProposalSucceedsEvenIfAlternativeRanOut() throws Exception {
        long ticket = ticketIn(ALTERNATIVE_PROPOSED);
        setStock(alternative, 0, false);
        assertThat(action(ticket, "propose-alternative", propose(alternative)).status()).isEqualTo(200);
    }

    @Test
    void proposingAnotherAlternativeWhileOneIsPendingIsInvalid() throws Exception {
        long ticket = ticketIn(ALTERNATIVE_PROPOSED);
        long third = newVariant(productId, "9", "Noir", 1, true);

        Reply reply = action(ticket, "propose-alternative", propose(third));

        assertThat(reply.status()).isEqualTo(409);
        assertThat(reply.code()).isEqualTo("INVALID_TICKET_TRANSITION");
    }

    @Test
    void newProposalAfterDeclineReplacesTheAlternative() throws Exception {
        long ticket = ticketIn(ALTERNATIVE_DECLINED);
        long third = newVariant(productId, "9", "Noir", 1, true);

        Reply reply = action(ticket, "propose-alternative", propose(third));

        assertThat(reply.status()).isEqualTo(200);
        assertThat(reply.body().get("alternativeVariantId").asLong()).isEqualTo(third);
        assertThat(reply.body().at("/alternativeVariant/size").asText()).isEqualTo("9");
    }

    @Test
    void completeUsesTheAuthenticatedNameWhenOmittedAndTheGivenNameOtherwise() throws Exception {
        long omitted = ticketIn(PENDING);
        action(omitted, "found", runner("Alex"));
        assertThat(action(omitted, "complete", null).body().get("runnerName").asText()).isEqualTo(MANAGER_NAME);

        long replaced = ticketIn(PENDING);
        action(replaced, "found", runner("Alex"));
        assertThat(action(replaced, "complete", runner("Sam")).body().get("runnerName").asText()).isEqualTo("Sam");
    }
}
