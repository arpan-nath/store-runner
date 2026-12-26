package com.storerunner.service;

import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.auth.StoreAccess;
import com.storerunner.domain.PushSubscription;
import com.storerunner.domain.StaffRole;
import com.storerunner.error.ApiException;
import com.storerunner.push.PushEndpointValidator;
import com.storerunner.repository.PushSubscriptionRepository;
import com.storerunner.web.dto.PushSubscribeRequest;
import com.storerunner.web.dto.PushSubscriptionResponse;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Abonnements Web Push (§4.15, §4.16). */
@Service
public class PushSubscriptionService {

    public record Result(PushSubscriptionResponse subscription, boolean created) {}

    private final StoreAccess access;
    private final PushSubscriptionRepository subscriptions;
    private final PushEndpointValidator endpoints;
    private final Clock clock;
    private final TransactionTemplate transaction;

    public PushSubscriptionService(StoreAccess access, PushSubscriptionRepository subscriptions,
            PushEndpointValidator endpoints, Clock clock, PlatformTransactionManager transactionManager) {
        this.access = access;
        this.subscriptions = subscriptions;
        this.endpoints = endpoints;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    /** Upsert par endpoint. Si une requête concurrente vient de le créer, la seconde tentative le met à jour. */
    public Result subscribe(AuthenticatedStaff staff, PushSubscribeRequest request) {
        if (staff.role() != StaffRole.MANAGER && !staff.role().name().equals(request.role().name())) {
            throw ApiException.forbidden("Abonnement réservé au rôle " + request.role() + ".");
        }
        access.requireStore(staff, request.storeId());
        if (!endpoints.isAllowed(request.endpoint())) {
            throw ApiException.validation("endpoint : service Web Push non autorisé");
        }
        try {
            return transaction.execute(status -> upsert(request));
        } catch (DataIntegrityViolationException e) {
            if (!isEndpointCollision(e)) {
                throw e;
            }
            return transaction.execute(status -> upsert(request));
        }
    }

    private Result upsert(PushSubscribeRequest request) {
        long storeId = request.storeId();
        Instant now = clock.instant();
        Optional<PushSubscription> existing = subscriptions.findByEndpoint(request.endpoint());
        existing.ifPresent(s -> s.update(storeId, request.role(), request.subscriberName(), request.keys().p256dh(),
                request.keys().auth(), now));
        PushSubscription saved = existing.orElseGet(() -> subscriptions.saveAndFlush(
                new PushSubscription(storeId, request.role(), request.subscriberName(), request.endpoint(),
                        request.keys().p256dh(), request.keys().auth(), now)));
        return new Result(PushSubscriptionResponse.from(saved), existing.isEmpty());
    }

    private static boolean isEndpointCollision(DataIntegrityViolationException e) {
        String cause = String.valueOf(e.getMostSpecificCause().getMessage());
        return cause.toLowerCase(Locale.ROOT).contains("uk_push_subscriptions_endpoint");
    }

    /** Un abonnement inconnu est ignoré ; celui d'un autre magasin est protégé. */
    public void unsubscribe(AuthenticatedStaff staff, String endpoint) {
        subscriptions.findStoreId(endpoint).ifPresent(storeId -> access.requireOwned(staff, storeId));
        subscriptions.deleteByEndpoint(endpoint);
    }
}
