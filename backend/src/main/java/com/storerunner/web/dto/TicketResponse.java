package com.storerunner.web.dto;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

/** Ticket complet avec variantes dénormalisées (§4.5), aussi utilisé comme payload STOMP. */
public record TicketResponse(
        @JsonUnwrapped TicketSummary ticket,
        TicketVariantResponse requestedVariant,
        TicketVariantResponse alternativeVariant) {}
