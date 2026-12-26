package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record CreateTicketRequest(
        @NotNull(message = "requis") Long storeId,
        @NotNull(message = "requis") Long requestedVariantId,
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String associateName,
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String zoneLabel) {}
