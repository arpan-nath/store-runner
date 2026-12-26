package com.storerunner.domain;

import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import java.util.EnumSet;
import java.util.Set;

/** Machine à états des tickets (api-contract §3) : seule source des transitions autorisées. */
public enum TicketAction {
    FOUND(TicketStatus.FOUND,
            TicketStatus.PENDING, TicketStatus.ALTERNATIVE_ACCEPTED, TicketStatus.ALTERNATIVE_DECLINED),
    OUT_OF_STOCK(TicketStatus.OUT_OF_STOCK,
            TicketStatus.PENDING, TicketStatus.ALTERNATIVE_ACCEPTED, TicketStatus.ALTERNATIVE_DECLINED),
    PROPOSE_ALTERNATIVE(TicketStatus.ALTERNATIVE_PROPOSED,
            TicketStatus.PENDING, TicketStatus.ALTERNATIVE_DECLINED),
    ACCEPT_ALTERNATIVE(TicketStatus.ALTERNATIVE_ACCEPTED, TicketStatus.ALTERNATIVE_PROPOSED),
    DECLINE_ALTERNATIVE(TicketStatus.ALTERNATIVE_DECLINED, TicketStatus.ALTERNATIVE_PROPOSED),
    COMPLETE(TicketStatus.COMPLETED, TicketStatus.FOUND),
    CANCEL(TicketStatus.CANCELLED, TicketStatus.PENDING);

    public enum Decision {
        APPLY,
        /** Rejeu : le ticket est déjà dans l'état cible, ne rien écrire ni publier. */
        ALREADY_APPLIED
    }

    private final TicketStatus target;
    private final Set<TicketStatus> allowedFrom;

    TicketAction(TicketStatus target, TicketStatus first, TicketStatus... rest) {
        this.target = target;
        this.allowedFrom = EnumSet.of(first, rest);
    }

    public TicketStatus target() {
        return target;
    }

    public Decision decide(TicketStatus current) {
        if (allowedFrom.contains(current)) {
            return Decision.APPLY;
        }
        if (current == target) {
            return Decision.ALREADY_APPLIED;
        }
        throw rejection(current);
    }

    public ApiException rejection(TicketStatus current) {
        if (this == CANCEL) {
            return ApiException.ticketConflict("Seul un ticket PENDING peut être annulé (statut " + current + ").");
        }
        return current.isTerminal()
                ? new ApiException(ErrorCode.TICKET_ALREADY_RESOLVED, "Le ticket est déjà clos (" + current + ").")
                : new ApiException(ErrorCode.INVALID_TICKET_TRANSITION,
                        "Transition " + this + " interdite depuis " + current + ".");
    }
}
