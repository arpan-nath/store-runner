package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record RunnerRequest(
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String runnerName) {}
