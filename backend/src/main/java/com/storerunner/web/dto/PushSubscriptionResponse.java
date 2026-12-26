package com.storerunner.web.dto;

import com.storerunner.domain.PushRole;
import com.storerunner.domain.PushSubscription;

public record PushSubscriptionResponse(long id, long storeId, PushRole role, String endpoint) {

    public static PushSubscriptionResponse from(PushSubscription s) {
        return new PushSubscriptionResponse(s.getId(), s.getStoreId(), s.getRole(), s.getEndpoint());
    }
}
