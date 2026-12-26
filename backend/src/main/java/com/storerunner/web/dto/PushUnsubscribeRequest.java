package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;

public record PushUnsubscribeRequest(@NotBlank(message = "requis") String endpoint) {}
