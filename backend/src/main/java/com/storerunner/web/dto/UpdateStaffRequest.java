package com.storerunner.web.dto;

import com.storerunner.domain.StaffRole;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Champ absent ou {@code null} : inchangé. */
public record UpdateStaffRequest(
        @Size(min = 1, max = 80, message = "1 à 80 caractères") String name,
        StaffRole role,
        @Pattern(regexp = PinLoginRequest.PIN, message = "4 à 6 chiffres") String pin,
        Boolean isActive) {

    public UpdateStaffRequest {
        name = name == null ? null : name.strip();
    }

    public boolean isEmpty() {
        return name == null && role == null && pin == null && isActive == null;
    }

    /** Le PIN ne doit pas apparaître dans les logs. */
    @Override
    public String toString() {
        return "UpdateStaffRequest[name=" + name + ", role=" + role + ", isActive=" + isActive + "]";
    }
}
