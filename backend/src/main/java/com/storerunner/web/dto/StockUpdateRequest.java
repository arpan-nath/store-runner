package com.storerunner.web.dto;

import jakarta.validation.constraints.PositiveOrZero;

public record StockUpdateRequest(
        @PositiveOrZero(message = "doit être supérieur ou égal à 0") Integer stockQuantity, Boolean isAvailable) {}
