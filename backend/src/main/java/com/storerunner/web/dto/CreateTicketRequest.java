package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;

/**
 * {@code associateName} omis ou vide : nom du membre authentifié.
 *
 * <p>{@code clientRequestId} est une String validée, pas un UUID : Jackson et {@link UUID#fromString}
 * acceptent d'autres écritures (base64, « 1-1-1-1-1 »).
 */
public record CreateTicketRequest(
        @NotNull(message = "requis") Long storeId,
        @NotNull(message = "requis") Long requestedVariantId,
        @Size(max = 80, message = "80 caractères maximum") String associateName,
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String zoneLabel,
        @Pattern(regexp = CANONICAL_UUID, message = "UUID attendu (8-4-4-4-12)") String clientRequestId) {

    static final String CANONICAL_UUID = "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";

    /** Clé en minuscules, telle que stockée et comparée ; {@code null} si la demande n'en porte pas. */
    public String normalizedClientRequestId() {
        return clientRequestId == null ? null : UUID.fromString(clientRequestId).toString();
    }
}
