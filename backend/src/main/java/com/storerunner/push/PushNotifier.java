package com.storerunner.push;

import com.storerunner.domain.PushRole;
import com.storerunner.domain.PushSubscription;
import com.storerunner.repository.PushSubscriptionRepository;
import com.storerunner.web.dto.TicketResponse;
import com.storerunner.web.dto.TicketSummary;
import com.storerunner.web.dto.TicketVariantResponse;
import java.util.List;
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

    public PushNotifier(PushSubscriptionRepository subscriptions, PushSender sender,
            @Qualifier("pushExecutor") TaskExecutor executor) {
        this.subscriptions = subscriptions;
        this.sender = sender;
        this.executor = executor;
    }

    public void ticketCreated(TicketResponse response) {
        TicketSummary ticket = response.ticket();
        String location = response.requestedVariant().variant().locationCode();
        String suffix = location == null || location.isBlank() ? "" : " (" + location + ")";
        PushNotificationPayload payload = payload(ticket, "Nouveau ticket #" + ticket.ticketNumber(),
                describe(response.requestedVariant()) + suffix, "/runner");
        afterCommit(payload, () -> subscriptions.findByStoreIdAndRole(ticket.storeId(), PushRole.RUNNER));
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
                () -> subscriptions.findForAssociate(ticket.storeId(), ticket.associateName().strip()));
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

    private void afterCommit(PushNotificationPayload payload, Supplier<List<PushSubscription>> recipients) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                submit(payload, () -> recipients.get().forEach(to -> submit(payload, () -> deliver(to, payload))));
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
