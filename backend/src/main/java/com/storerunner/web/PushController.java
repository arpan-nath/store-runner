package com.storerunner.web;

import com.storerunner.auth.AllowedRoles;
import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.config.PushProperties;
import com.storerunner.domain.StaffRole;
import com.storerunner.service.PushSubscriptionService;
import com.storerunner.web.dto.PushSubscribeRequest;
import com.storerunner.web.dto.PushSubscriptionResponse;
import com.storerunner.web.dto.PushUnsubscribeRequest;
import com.storerunner.web.dto.VapidPublicKeyResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/push")
public class PushController {

    private final PushSubscriptionService subscriptions;
    private final PushProperties properties;

    public PushController(PushSubscriptionService subscriptions, PushProperties properties) {
        this.subscriptions = subscriptions;
        this.properties = properties;
    }

    @GetMapping("/vapid-public-key")
    @AllowedRoles({StaffRole.ASSOCIATE, StaffRole.RUNNER})
    VapidPublicKeyResponse vapidPublicKey() {
        boolean enabled = properties.enabled();
        return new VapidPublicKeyResponse(enabled, enabled ? properties.vapidPublicKey() : null);
    }

    @PostMapping("/subscribe")
    @AllowedRoles({StaffRole.ASSOCIATE, StaffRole.RUNNER})
    ResponseEntity<PushSubscriptionResponse> subscribe(
            AuthenticatedStaff staff, @Valid @RequestBody PushSubscribeRequest request) {
        PushSubscriptionService.Result result = subscriptions.subscribe(staff, request);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(result.subscription());
    }

    @DeleteMapping("/subscribe")
    @AllowedRoles({StaffRole.ASSOCIATE, StaffRole.RUNNER})
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void unsubscribe(AuthenticatedStaff staff, @Valid @RequestBody PushUnsubscribeRequest request) {
        subscriptions.unsubscribe(staff, request.endpoint());
    }
}
