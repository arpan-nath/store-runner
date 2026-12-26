package com.storerunner.web;

import com.storerunner.auth.AllowedRoles;
import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.PublicEndpoint;
import com.storerunner.domain.StaffRole;
import com.storerunner.service.AuthService;
import com.storerunner.web.dto.AuthenticatedStaffResponse;
import com.storerunner.web.dto.PinLoginRequest;
import com.storerunner.web.dto.PinLoginResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService auth;

    public AuthController(AuthService auth) {
        this.auth = auth;
    }

    @PostMapping("/pin-login")
    @PublicEndpoint
    PinLoginResponse login(@Valid @RequestBody PinLoginRequest request, HttpServletRequest http) {
        return auth.login(request, http.getRemoteAddr());
    }

    @GetMapping("/me")
    @AllowedRoles({StaffRole.ASSOCIATE, StaffRole.RUNNER})
    AuthenticatedStaffResponse me(AuthenticatedStaff staff) {
        return auth.describe(staff);
    }
}
