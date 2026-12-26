package com.storerunner.realtime;

import com.storerunner.web.dto.TicketResponse;
import com.storerunner.web.dto.VariantResponse;
import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Diffuse les événements uniquement après le commit de la transaction courante, dans l'ordre des
 * appels. Un rollback les abandonne. Doit être appelé dans une transaction.
 */
@Component
public class StoreEventPublisher {

    private static final Logger log = LoggerFactory.getLogger(StoreEventPublisher.class);

    private final SimpMessagingTemplate messaging;
    private final Clock clock;

    public StoreEventPublisher(SimpMessagingTemplate messaging, Clock clock) {
        this.messaging = messaging;
        this.clock = clock;
    }

    public void ticketCreated(TicketResponse ticket) {
        afterCommit("tickets", StoreEvent.Type.TICKET_CREATED, ticket.ticket().storeId(), ticket);
    }

    public void ticketUpdated(TicketResponse ticket) {
        afterCommit("tickets", StoreEvent.Type.TICKET_UPDATED, ticket.ticket().storeId(), ticket);
    }

    public void inventoryUpdated(long storeId, VariantResponse variant) {
        afterCommit("inventory", StoreEvent.Type.INVENTORY_UPDATED, storeId, variant);
    }

    private void afterCommit(String topic, StoreEvent.Type type, long storeId, Object payload) {
        String destination = "/topic/stores/" + storeId + "/" + topic;
        StoreEvent event = new StoreEvent(type, storeId, clock.instant(), payload);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    messaging.convertAndSend(destination, event);
                } catch (RuntimeException e) {
                    // La donnée est committée : l'appel REST a réussi, le client se resynchronise par REST (§5.5).
                    log.error("Échec de publication de {} sur {}", type, destination, e);
                }
            }
        });
    }
}
