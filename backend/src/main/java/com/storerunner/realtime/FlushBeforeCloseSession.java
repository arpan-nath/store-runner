package com.storerunner.realtime;

import java.io.IOException;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.SessionLimitExceededException;

/**
 * Garantit « ERROR puis fermeture » (§5.1). Si un autre thread est en train d'envoyer, Spring met la trame
 * ERROR en tampon puis ferme aussitôt, ce qui la perd. Ici, la fermeture {@code PROTOCOL_ERROR} attend la fin
 * des envois en cours : le dernier thread qui sort de {@link #sendMessage} a vidé le tampon, et c'est lui qui ferme.
 *
 * <p>Personne n'attend un autre thread, et la fermeture part sans le verrou d'envoi : les callbacks que Tomcat
 * exécute pendant {@code close} ne peuvent donc pas créer d'interblocage. Les autres fermetures (session trop
 * lente, arrêt du serveur) restent immédiates.
 */
public class FlushBeforeCloseSession extends ConcurrentWebSocketSessionDecorator {

    /** Threads actuellement dans {@code super.sendMessage}. */
    private final AtomicInteger senders = new AtomicInteger();
    private volatile boolean closeRequested;
    private volatile boolean limitExceeded;

    public FlushBeforeCloseSession(WebSocketSession delegate, int sendTimeLimit, int bufferSizeLimit) {
        super(delegate, sendTimeLimit, bufferSizeLimit);
    }

    @Override
    public void sendMessage(WebSocketMessage<?> message) throws IOException {
        if (closeRequested) {
            // Rien ne suit une trame ERROR, mais un client bloqué doit toujours atteindre la limite d'envoi.
            if (getTimeSinceSendStarted() > getSendTimeLimit()) {
                throw new SessionLimitExceededException(
                        "Envoi trop long avant fermeture, session " + getId(), CloseStatus.SESSION_NOT_RELIABLE);
            }
            return;
        }
        senders.incrementAndGet();
        try {
            super.sendMessage(message);
        } catch (SessionLimitExceededException e) {
            limitExceeded = true;
            throw e;
        } finally {
            if (senders.decrementAndGet() == 0 && closeRequested) {
                closeQuietly();
            }
        }
    }

    @Override
    public void close(CloseStatus status) throws IOException {
        if (!CloseStatus.PROTOCOL_ERROR.equals(status) || limitExceeded) {
            super.close(status);
            return;
        }
        // Publier la demande avant de lire le compteur : l'un des deux threads au moins voit l'autre.
        closeRequested = true;
        if (senders.get() == 0) {
            super.close(status);
        }
    }

    /** L'échec de fermeture ne doit pas masquer le résultat de l'envoi ; Spring l'ignore aussi après un ERROR. */
    private void closeQuietly() {
        try {
            super.close(CloseStatus.PROTOCOL_ERROR);
        } catch (IOException e) {
            // connexion déjà perdue
        }
    }
}
