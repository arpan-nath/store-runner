package com.storerunner.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** Abonnement Web Push d'un navigateur, identifié par son {@code endpoint}. */
@Entity
@Table(name = "push_subscriptions")
public class PushSubscription {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long storeId;

    @Enumerated(EnumType.STRING)
    private PushRole role;

    private String subscriberName;
    private String endpoint;
    private String p256dh;
    private String auth;
    private Instant createdAt;
    private Instant updatedAt;

    protected PushSubscription() {}

    public PushSubscription(long storeId, PushRole role, String subscriberName, String endpoint, String p256dh,
            String auth, Instant now) {
        this.endpoint = endpoint;
        this.createdAt = now;
        update(storeId, role, subscriberName, p256dh, auth, now);
    }

    public final void update(
            long newStoreId, PushRole newRole, String newSubscriberName, String newP256dh, String newAuth, Instant now) {
        this.storeId = newStoreId;
        this.role = newRole;
        this.subscriberName = newSubscriberName;
        this.p256dh = newP256dh;
        this.auth = newAuth;
        this.updatedAt = now;
    }

    public Long getId() {
        return id;
    }

    public Long getStoreId() {
        return storeId;
    }

    public PushRole getRole() {
        return role;
    }

    public String getSubscriberName() {
        return subscriberName;
    }

    public String getEndpoint() {
        return endpoint;
    }

    public String getP256dh() {
        return p256dh;
    }

    public String getAuth() {
        return auth;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
