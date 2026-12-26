package com.storerunner.realtime;

import java.time.Instant;

/** Enveloppe commune des messages STOMP (§5.2). */
public record StoreEvent(Type type, long storeId, Instant occurredAt, Object payload) {

    public enum Type {
        TICKET_CREATED,
        TICKET_UPDATED,
        INVENTORY_UPDATED
    }
}
