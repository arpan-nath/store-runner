package com.storerunner.web.dto;

import jakarta.validation.constraints.Size;

/** {@code runnerName} omis ou vide : nom du membre authentifié. */
public record RunnerRequest(
        @Size(max = 80, message = "80 caractères maximum") String runnerName) {}
