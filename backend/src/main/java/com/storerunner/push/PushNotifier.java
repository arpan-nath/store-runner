package com.storerunner.push;

import com.storerunner.domain.PushRole;
import com.storerunner.domain.TicketStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import com.storerunner.domain.PushSubscription;
import com.storerunner.repository.PushSubscriptionRepository;
import com.storerunner.web.dto.TicketResponse;
import com.storerunner.web.dto.TicketSummary;
import com.storerunner.web.dto.TicketVariantResponse;
import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.TaskExecutor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Notifie les abonnés après le commit de la transaction courante, hors du thread de la requête. Une
 * tâche par abonné : un envoi lent ou en échec n'affecte pas les autres. Doit être appelé dans une
 * transaction.
 */
@Component
public class PushNotifier {

    private static final Logger log = LoggerFactory.getLogger(PushNotifier.class);

    private final PushSubscriptionRepository subscriptions;
    private final PushSender sender;
    private final TaskExecutor executor;
    private final JdbcTemplate jdbc;

    public PushNotifier(PushSubscriptionRepository subscriptions, PushSender sender,
            @Qualifier("pushExecutor") TaskExecutor executor, JdbcTemplate jdbc) {
        this.subscriptions = subscriptions;
        this.sender = sender;
        this.executor = executor;
        this.jdbc = jdbc;
    }

    /**
     * L'envoi est asynchrone : si la demande a été annulée entre le commit et l'envoi, le ticket est déjà
     * {@code CANCELLED} et la notification « Nouveau ticket » est omise (§4.22).
     */
    public void ticketCreated(TicketResponse response) {
        TicketSummary ticket = response.ticket();
        String location = response.requestedVariant().variant().locationCode();
        String suffix = location == null || location.isBlank() ? "" : " (" + location + ")";
        PushNotificationPayload payload = payload(ticket, "Nouveau ticket #" + ticket.ticketNumber(),
                describe(response.requestedVariant()) + suffix, "/runner");
        afterCommit(payload, () -> subscriptions.findByStoreIdAndRole(ticket.storeId(), PushRole.RUNNER),
                () -> !cancelled(ticket.id()));
    }

    private boolean cancelled(long ticketId) {
        try {
            // SQL direct : même raison que StoreEventPublisher, pas d'entité en cache.
            List<String> status = jdbc.queryForList("SELECT status FROM tickets WHERE id = ?", String.class, ticketId);
            return !status.isEmpty() && TicketStatus.CANCELLED.name().equals(status.getFirst());
        } catch (RuntimeException e) {
            log.error("Lecture du statut du ticket {} impossible avant notification", ticketId, e);
            return false;
        }
    }

    public void ticketFound(TicketResponse response, boolean onAlternative) {
        notifyAssociate(response, "Ticket #" + response.ticket().ticketNumber() + " trouvé",
                describe(handled(response, onAlternative)) + " est prêt");
    }

    public void ticketOutOfStock(TicketResponse response, boolean onAlternative) {
        notifyAssociate(response, "Ticket #" + response.ticket().ticketNumber() + " en rupture",
                describe(handled(response, onAlternative)) + " est en rupture de stock");
    }

    public void alternativeProposed(TicketResponse response) {
        notifyAssociate(response, "Alternative proposée (#" + response.ticket().ticketNumber() + ")",
                describe(response.alternativeVariant()) + " proposée");
    }

    private void notifyAssociate(TicketResponse response, String title, String body) {
        TicketSummary ticket = response.ticket();
        afterCommit(payload(ticket, title, body, "/floor"),
                () -> subscriptions.findForAssociate(ticket.storeId(), ticket.associateName().strip()), () -> true);
    }

    private static TicketVariantResponse handled(TicketResponse response, boolean onAlternative) {
        return onAlternative ? response.alternativeVariant() : response.requestedVariant();
    }

    private static String describe(TicketVariantResponse view) {
        return view.product().name() + " · " + view.variant().size() + " · " + view.variant().color();
    }

    private static PushNotificationPayload payload(TicketSummary ticket, String title, String body, String url) {
        return new PushNotificationPayload(title, body, url, ticket.id(), "ticket-" + ticket.ticketNumber());
    }

    private void afterCommit(PushNotificationPayload payload, Supplier<List<PushSubscription>> recipients,
            BooleanSupplier stillWanted) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                submit(payload, () -> recipients.get().forEach(
                        to -> submit(payload, () -> {
                            if (stillWanted.getAsBoolean()) {
                                deliver(to, payload);
                            }
                        })));
            }
        });
    }

    /** Ni un refus du pool ni une erreur de la tâche ne remontent : la donnée est déjà committée. */
    private void submit(PushNotificationPayload payload, Runnable task) {
        try {
            executor.execute(() -> {
                try {
                    task.run();
                } catch (RuntimeException e) {
                    log.error("Échec de notification pour le ticket {}", payload.ticketId(), e);
                }
            });
        } catch (RuntimeException e) {
            log.error("Notification abandonnée pour le ticket {}", payload.ticketId(), e);
        }
    }

    private void deliver(PushSubscription to, PushNotificationPayload payload) {
        if (sender.send(to, payload) == PushSendResult.GONE) {
            subscriptions.deleteByEndpoint(to.getEndpoint());
            log.info("Abonnement push {} expiré, supprimé", to.getId());
        }
    }
}
