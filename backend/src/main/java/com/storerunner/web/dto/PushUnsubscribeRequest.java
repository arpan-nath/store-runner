package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;

/** {@code endpoint} est débarrassé de ses espaces de bord, comme à l'inscription. */
public record PushUnsubscribeRequest(@NotBlank(message = "requis") String endpoint) {

    public PushUnsubscribeRequest {
        endpoint = endpoint == null ? null : endpoint.strip();
    }
}
