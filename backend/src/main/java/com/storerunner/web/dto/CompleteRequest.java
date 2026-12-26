package com.storerunner.web.dto;

import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** {@code runnerName} facultatif, mais non vide s'il est présent. */
public record CompleteRequest(
        @Pattern(regexp = "(?s).*\\S.*", message = "ne doit pas être vide")
        @Size(max = 80, message = "80 caractères maximum")
        String runnerName) {}
