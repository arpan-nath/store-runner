package com.storerunner.web.dto;

import com.storerunner.domain.ClientRequestId;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** {@code associateName} omis ou vide : nom du membre authentifié. */
public record CreateTicketRequest(
        @NotNull(message = "requis") Long storeId,
        @NotNull(message = "requis") Long requestedVariantId,
        @Size(max = 80, message = "80 caractères maximum") String associateName,
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String zoneLabel,
        @Pattern(regexp = ClientRequestId.PATTERN, message = ClientRequestId.INVALID_MESSAGE) String clientRequestId) {

    /** Clé en minuscules, telle que stockée et comparée ; {@code null} si la demande n'en porte pas. */
    public String normalizedClientRequestId() {
        return clientRequestId == null ? null : ClientRequestId.normalize(clientRequestId);
    }
}
