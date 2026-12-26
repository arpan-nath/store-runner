package com.storerunner.web.dto;

import com.storerunner.domain.PushRole;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** {@code subscriberName} est normalisé avant validation : espaces retirés, vide ramené à {@code null}. */
public record PushSubscribeRequest(
        @NotNull(message = "requis") Long storeId,
        @NotNull(message = "requis") PushRole role,
        @Size(max = 80, message = "80 caractères maximum") String subscriberName,
        @NotBlank(message = "requis") @Size(max = 512, message = "512 caractères maximum") String endpoint,
        @NotNull(message = "requis") @Valid Keys keys) {

    public PushSubscribeRequest {
        subscriberName = subscriberName == null || subscriberName.isBlank() ? null : subscriberName.strip();
    }

    public record Keys(
            @NotBlank(message = "requis") @Size(max = 255, message = "255 caractères maximum") String p256dh,
            @NotBlank(message = "requis") @Size(max = 255, message = "255 caractères maximum") String auth) {}
}
