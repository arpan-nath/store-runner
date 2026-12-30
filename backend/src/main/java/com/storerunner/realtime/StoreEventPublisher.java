package com.storerunner.realtime;

import com.storerunner.domain.TicketStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import com.storerunner.web.dto.TicketResponse;
import com.storerunner.web.dto.VariantResponse;
import java.time.Clock;
import java.util.List;
import java.util.concurrent.locks.ReentrantLock;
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
    private final JdbcTemplate jdbc;

    /**
     * Sérialise les envois des événements d'un même ticket. Deux requêtes simultanées publient chacune après
     * leur commit, verrou de base relâché : sans cela, le TICKET_UPDATED d'une annulation pourrait partir
     * avant le TICKET_CREATED du même ticket (§5.5).
     */
    private final ReentrantLock[] ticketLocks = new ReentrantLock[64];

    public StoreEventPublisher(SimpMessagingTemplate messaging, Clock clock, JdbcTemplate jdbc) {
        this.messaging = messaging;
        this.clock = clock;
        this.jdbc = jdbc;
        for (int i = 0; i < ticketLocks.length; i++) {
            ticketLocks[i] = new ReentrantLock();
        }
    }

    private ReentrantLock lockFor(long ticketId) {
        return ticketLocks[Math.floorMod(Long.hashCode(ticketId), ticketLocks.length)];
    }

    /**
     * Si le ticket est déjà {@code CANCELLED} au moment de l'envoi, une annulation a été committée depuis la
     * création. Comme les envois d'un ticket sont sérialisés, son TICKET_UPDATED est déjà parti, ou partira
     * ensuite et ne trouvera pas le ticket chez le client. Annoncer la création ferait sonner un ticket
     * annulé : elle est omise (§4.22).
     */
    public void ticketCreated(TicketResponse ticket) {
        long ticketId = ticket.ticket().id();
        afterCommit("tickets", StoreEvent.Type.TICKET_CREATED, ticket.ticket().storeId(), ticket, ticketId);
    }

    public void ticketUpdated(TicketResponse ticket) {
        afterCommit("tickets", StoreEvent.Type.TICKET_UPDATED, ticket.ticket().storeId(), ticket,
                ticket.ticket().id());
    }

    public void inventoryUpdated(long storeId, VariantResponse variant) {
        afterCommit("inventory", StoreEvent.Type.INVENTORY_UPDATED, storeId, variant, null);
    }

    private void afterCommit(String topic, StoreEvent.Type type, long storeId, Object payload, Long ticketId) {
        String destination = "/topic/stores/" + storeId + "/" + topic;
        StoreEvent event = new StoreEvent(type, storeId, clock.instant(), payload);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                if (ticketId == null) {
                    send(destination, event, type);
                    return;
                }
                ReentrantLock lock = lockFor(ticketId);
                lock.lock();
                try {
                    if (type == StoreEvent.Type.TICKET_CREATED && cancelled(ticketId)) {
                        return;
                    }
                    send(destination, event, type);
                } finally {
                    lock.unlock();
                }
            }
        });
    }

    /**
     * Lecture SQL directe : pendant {@code afterCommit}, le contexte de persistance de la transaction qui
     * vient de committer est encore lié au thread, et {@code findById} renverrait l'entité en cache, encore
     * {@code PENDING}, au lieu de l'état committé par l'annulation.
     */
    private boolean cancelled(long ticketId) {
        try {
            List<String> status = jdbc.queryForList("SELECT status FROM tickets WHERE id = ?", String.class, ticketId);
            return !status.isEmpty() && TicketStatus.CANCELLED.name().equals(status.getFirst());
        } catch (RuntimeException e) {
            // Dans le doute, publier : une demande envoyée doit arriver au backstore.
            log.error("Lecture du statut du ticket {} impossible avant publication", ticketId, e);
            return false;
        }
    }

    private void send(String destination, StoreEvent event, StoreEvent.Type type) {
        try {
            messaging.convertAndSend(destination, event);
        } catch (RuntimeException e) {
            // La donnée est committée : l'appel REST a réussi, le client se resynchronise par REST (§5.5).
            log.error("Échec de publication de {} sur {}", type, destination, e);
        }
    }
}
