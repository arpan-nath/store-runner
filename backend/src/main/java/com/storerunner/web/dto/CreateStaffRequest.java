package com.storerunner.web.dto;

import com.storerunner.domain.StaffRole;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record CreateStaffRequest(
        @NotBlank(message = "requis") @Size(max = 80, message = "80 caractères maximum") String name,
        @NotNull(message = "requis") StaffRole role,
        @NotNull(message = "requis") @Pattern(regexp = PinLoginRequest.PIN, message = "4 à 6 chiffres") String pin) {

    public CreateStaffRequest {
        name = name == null ? null : name.strip();
    }

    /** Le PIN ne doit pas apparaître dans les logs. */
    @Override
    public String toString() {
        return "CreateStaffRequest[name=" + name + ", role=" + role + "]";
    }
}
