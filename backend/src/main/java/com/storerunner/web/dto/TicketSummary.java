package com.storerunner.web.dto;

import com.storerunner.domain.Ticket;
import com.storerunner.domain.TicketStatus;
import java.time.Instant;

/** Ticket limité aux champs persistés (§6). */
public record TicketSummary(
        long id,
        long storeId,
        int ticketNumber,
        long requestedVariantId,
        Long alternativeVariantId,
        String associateName,
        String zoneLabel,
        TicketStatus status,
        String runnerName,
        Instant createdAt,
        Instant updatedAt,
        Instant resolvedAt,
        String clientRequestId) {

    public static TicketSummary from(Ticket t) {
        return new TicketSummary(t.getId(), t.getStoreId(), t.getTicketNumber(), t.getRequestedVariantId(),
                t.getAlternativeVariantId(), t.getAssociateName(), t.getZoneLabel(), t.getStatus(), t.getRunnerName(),
                t.getCreatedAt(), t.getUpdatedAt(), t.getResolvedAt(), t.getClientRequestId());
    }
}
