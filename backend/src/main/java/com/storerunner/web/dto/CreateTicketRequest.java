package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** {@code associateName} omis ou vide : nom du membre authentifié. */
public record CreateTicketRequest(
        @NotNull(message = "requis") Long storeId,
        @NotNull(message = "requis") Long requestedVariantId,
        @Size(max = 80, message = "80 caractères maximum") String associateName,
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String zoneLabel) {}
