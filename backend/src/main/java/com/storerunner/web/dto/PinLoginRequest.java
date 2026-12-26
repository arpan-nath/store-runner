package com.storerunner.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Locale;

/** {@code storeCode} est normalisé avant validation : sans espaces de bord, en majuscules. */
public record PinLoginRequest(
        @NotBlank(message = "requis") @Size(max = 32, message = "32 caractères maximum") String storeCode,
        @NotNull(message = "requis") @Pattern(regexp = PIN, message = "4 à 6 chiffres") String pin) {

    static final String PIN = "^\\d{4,6}$";

    public PinLoginRequest {
        storeCode = storeCode == null ? null : storeCode.strip().toUpperCase(Locale.ROOT);
    }

    /** Le PIN ne doit pas apparaître dans les logs. */
    @Override
    public String toString() {
        return "PinLoginRequest[storeCode=" + storeCode + "]";
    }
}
