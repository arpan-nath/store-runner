package com.storerunner.web.dto;

/** {@code ticket} vaut {@code null}, sans être omis, si la demande a été annulée avant d'arriver (§4.22). */
public record ClientRequestCancellationResponse(String clientRequestId, Outcome outcome, TicketResponse ticket) {

    public enum Outcome {
        CANCELLED,
        CANCELLED_BEFORE_CREATION
    }

    public static ClientRequestCancellationResponse cancelled(String clientRequestId, TicketResponse ticket) {
        return new ClientRequestCancellationResponse(clientRequestId, Outcome.CANCELLED, ticket);
    }

    public static ClientRequestCancellationResponse beforeCreation(String clientRequestId) {
        return new ClientRequestCancellationResponse(clientRequestId, Outcome.CANCELLED_BEFORE_CREATION, null);
    }
}
