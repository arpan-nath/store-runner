package com.storerunner.web.dto;

import jakarta.validation.constraints.NotNull;

public record AlternativeDecisionRequest(@NotNull(message = "requis") Boolean accepted) {}
