package com.storerunner.web;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.service.StaffService;
import com.storerunner.web.dto.CreateStaffRequest;
import com.storerunner.web.dto.StaffListResponse;
import com.storerunner.web.dto.StaffResponse;
import com.storerunner.web.dto.UpdateStaffRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Réservé à MANAGER : aucune méthode ne porte {@code @AllowedRoles}. */
@RestController
@RequestMapping("/api/v1/admin/staff")
public class AdminStaffController {

    private final StaffService staffMembers;

    public AdminStaffController(StaffService staffMembers) {
        this.staffMembers = staffMembers;
    }

    @GetMapping
    StaffListResponse list(AuthenticatedStaff manager) {
        return staffMembers.list(manager.storeId());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    StaffResponse create(AuthenticatedStaff manager, @Valid @RequestBody CreateStaffRequest request) {
        return staffMembers.create(manager.storeId(), request);
    }

    @PatchMapping("/{staffId}")
    StaffResponse update(AuthenticatedStaff manager, @PathVariable long staffId,
            @Valid @RequestBody UpdateStaffRequest request) {
        return staffMembers.update(manager, staffId, request);
    }
}
