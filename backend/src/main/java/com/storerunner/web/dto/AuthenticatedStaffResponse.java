package com.storerunner.web.dto;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.domain.StaffRole;

public record AuthenticatedStaffResponse(
        long id, long storeId, String storeCode, String storeName, String name, StaffRole role) {

    public static AuthenticatedStaffResponse from(AuthenticatedStaff staff, String storeName) {
        return new AuthenticatedStaffResponse(
                staff.id(), staff.storeId(), staff.storeCode(), storeName, staff.name(), staff.role());
    }
}
