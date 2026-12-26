package com.storerunner.web.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.storerunner.domain.StaffMember;
import com.storerunner.domain.StaffRole;
import java.time.Instant;

/** Membre de l'équipe, sans aucune trace du PIN. */
public record StaffResponse(
        long id,
        long storeId,
        String name,
        StaffRole role,
        @JsonProperty("isActive") boolean isActive,
        Instant createdAt,
        Instant updatedAt) {

    public static StaffResponse from(StaffMember m) {
        return new StaffResponse(
                m.getId(), m.getStoreId(), m.getName(), m.getRole(), m.isActive(), m.getCreatedAt(), m.getUpdatedAt());
    }
}
