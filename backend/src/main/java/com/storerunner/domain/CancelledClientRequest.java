package com.storerunner.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** Pierre tombale : demande annulée avant son arrivée, dont la clé ne doit plus créer de ticket (§4.22). */
@Entity
@Table(name = "cancelled_client_requests")
public class CancelledClientRequest {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long storeId;
    private String clientRequestId;
    private Instant cancelledAt;

    protected CancelledClientRequest() {}

    public CancelledClientRequest(long storeId, String clientRequestId, Instant cancelledAt) {
        this.storeId = storeId;
        this.clientRequestId = clientRequestId;
        this.cancelledAt = cancelledAt;
    }
}
