package com.storerunner.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/**
 * Les variantes sont référencées par identifiant, sans association : charger un ticket ne doit pas
 * placer une variante non verrouillée dans le contexte de persistance, car un SELECT ... FOR UPDATE
 * ultérieur ne rafraîchirait pas l'instance déjà chargée. Les changements d'état passent par les
 * UPDATE conditionnels de TicketRepository, d'où l'absence de setters.
 */
@Entity
@Table(name = "tickets")
public class Ticket {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long storeId;
    private Integer ticketNumber;
    private Long requestedVariantId;
    private Long alternativeVariantId;
    private String associateName;
    private String zoneLabel;

    @Enumerated(EnumType.STRING)
    private TicketStatus status;

    private String runnerName;
    private Instant createdAt;
    private Instant updatedAt;
    private Instant resolvedAt;
    private String clientRequestId;

    protected Ticket() {}

    public Ticket(long storeId, int ticketNumber, long requestedVariantId, String associateName, String zoneLabel,
            String clientRequestId, Instant now) {
        this.storeId = storeId;
        this.ticketNumber = ticketNumber;
        this.requestedVariantId = requestedVariantId;
        this.associateName = associateName;
        this.zoneLabel = zoneLabel;
        this.clientRequestId = clientRequestId;
        this.status = TicketStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    /** Même demande : compare les valeurs stockées, donc après remplacement d'un {@code associateName} omis. */
    public boolean hasSameRequest(long requestedVariantId, String associateName, String zoneLabel) {
        return this.requestedVariantId == requestedVariantId
                && this.associateName.equals(associateName)
                && this.zoneLabel.equals(zoneLabel);
    }

    public Long getId() {
        return id;
    }

    public Long getStoreId() {
        return storeId;
    }

    public Integer getTicketNumber() {
        return ticketNumber;
    }

    public Long getRequestedVariantId() {
        return requestedVariantId;
    }

    public Long getAlternativeVariantId() {
        return alternativeVariantId;
    }

    public String getAssociateName() {
        return associateName;
    }

    public String getZoneLabel() {
        return zoneLabel;
    }

    public TicketStatus getStatus() {
        return status;
    }

    public String getRunnerName() {
        return runnerName;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public Instant getResolvedAt() {
        return resolvedAt;
    }

    public String getClientRequestId() {
        return clientRequestId;
    }
}
