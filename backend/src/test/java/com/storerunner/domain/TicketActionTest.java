package com.storerunner.domain;

import static com.storerunner.domain.TicketStatus.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** Matrice exhaustive action x statut (api-contract §3.1 à §3.3). */
class TicketActionTest {

    private static final Map<TicketAction, Set<TicketStatus>> ALLOWED = Map.of(
            TicketAction.FOUND, EnumSet.of(PENDING, ALTERNATIVE_ACCEPTED, ALTERNATIVE_DECLINED),
            TicketAction.OUT_OF_STOCK, EnumSet.of(PENDING, ALTERNATIVE_ACCEPTED, ALTERNATIVE_DECLINED),
            TicketAction.PROPOSE_ALTERNATIVE, EnumSet.of(PENDING, ALTERNATIVE_DECLINED),
            TicketAction.ACCEPT_ALTERNATIVE, EnumSet.of(ALTERNATIVE_PROPOSED),
            TicketAction.DECLINE_ALTERNATIVE, EnumSet.of(ALTERNATIVE_PROPOSED),
            TicketAction.COMPLETE, EnumSet.of(TicketStatus.FOUND),
            TicketAction.CANCEL, EnumSet.of(PENDING));

    private static final Map<TicketAction, TicketStatus> TARGET = Map.of(
            TicketAction.FOUND, TicketStatus.FOUND,
            TicketAction.OUT_OF_STOCK, TicketStatus.OUT_OF_STOCK,
            TicketAction.PROPOSE_ALTERNATIVE, ALTERNATIVE_PROPOSED,
            TicketAction.ACCEPT_ALTERNATIVE, ALTERNATIVE_ACCEPTED,
            TicketAction.DECLINE_ALTERNATIVE, ALTERNATIVE_DECLINED,
            TicketAction.COMPLETE, COMPLETED,
            TicketAction.CANCEL, CANCELLED);

    static Stream<Arguments> matrix() {
        return Arrays.stream(TicketAction.values())
                .flatMap(action -> Arrays.stream(TicketStatus.values()).map(status -> Arguments.of(action, status)));
    }

    @ParameterizedTest(name = "{0} depuis {1}")
    @MethodSource("matrix")
    void decidesEveryActionFromEveryStatus(TicketAction action, TicketStatus from) {
        assertThat(action.target()).isEqualTo(TARGET.get(action));
        if (ALLOWED.get(action).contains(from)) {
            assertThat(action.decide(from)).isEqualTo(TicketAction.Decision.APPLY);
        } else if (from == TARGET.get(action)) {
            assertThat(action.decide(from)).isEqualTo(TicketAction.Decision.ALREADY_APPLIED);
        } else {
            boolean terminal = EnumSet.of(TicketStatus.OUT_OF_STOCK, COMPLETED, CANCELLED).contains(from);
            ErrorCode expected = action == TicketAction.CANCEL ? ErrorCode.TICKET_CONFLICT
                    : terminal ? ErrorCode.TICKET_ALREADY_RESOLVED
                    : ErrorCode.INVALID_TICKET_TRANSITION;
            assertThatThrownBy(() -> action.decide(from))
                    .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo(expected));
        }
    }
}
