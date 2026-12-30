package com.storerunner.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.SessionLimitExceededException;

@Timeout(10)
class FlushBeforeCloseSessionTest {

    private final List<String> wire = new CopyOnWriteArrayList<>();
    private final CountDownLatch sending = new CountDownLatch(1);
    private final CountDownLatch release = new CountDownLatch(1);
    private final WebSocketSession socket = mock(WebSocketSession.class);
    private FlushBeforeCloseSession session;
    private CompletableFuture<Void> firstSend;

    /** Un premier envoi reste bloqué dans la socket tant que {@link #release} n'est pas ouvert. */
    private void startBlockedSend(int sendTimeLimit, int bufferSizeLimit) throws Exception {
        session = new FlushBeforeCloseSession(socket, sendTimeLimit, bufferSizeLimit);
        firstSend = CompletableFuture.runAsync(() -> send("CONNECTED"));
        sending.await();
    }

    @BeforeEach
    void recordWire() throws Exception {
        doAnswer(call -> {
            wire.add((String) call.<WebSocketMessage<?>>getArgument(0).getPayload());
            sending.countDown();
            release.await();
            return null;
        }).when(socket).sendMessage(any());
        doAnswer(call -> {
            wire.add("close " + call.<CloseStatus>getArgument(0).getCode());
            // Comme Tomcat : la fermeture rappelle l'application, dont un autre thread utilise la session.
            // Le délai détecte un interblocage ; un refus d'envoi est normal ici.
            CompletableFuture.runAsync(() -> send("tardif")).exceptionally(e -> null).get(5, TimeUnit.SECONDS);
            session.close(CloseStatus.PROTOCOL_ERROR);
            return null;
        }).when(socket).close(any());
    }

    @AfterEach
    void releaseSender() {
        release.countDown();
    }

    private void send(String text) {
        try {
            session.sendMessage(new TextMessage(text));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Test
    void protocolErrorWaitsForTheBufferedFrameThenClosesOnce() throws Exception {
        startBlockedSend(10_000, 1_000);
        send("ERROR");
        session.close(CloseStatus.PROTOCOL_ERROR);
        send("après ERROR");
        assertThat(wire).containsExactly("CONNECTED");

        release.countDown();
        firstSend.get(5, TimeUnit.SECONDS);
        assertThat(wire).containsExactly("CONNECTED", "ERROR", "close 1002");
    }

    @Test
    void otherStatusesCloseImmediatelyEvenDuringASend() throws Exception {
        startBlockedSend(10_000, 1_000);
        send("ERROR");
        session.close(CloseStatus.PROTOCOL_ERROR);
        session.close(CloseStatus.SESSION_NOT_RELIABLE);
        assertThat(wire).containsExactly("CONNECTED", "close 4500");
    }

    @Test
    void bufferLimitStillTerminatesTheSessionWithoutWaiting() throws Exception {
        startBlockedSend(10_000, 3);
        assertThatThrownBy(() -> send("ERROR")).isInstanceOf(SessionLimitExceededException.class);
        session.close(CloseStatus.PROTOCOL_ERROR);
        assertThat(wire).containsExactly("CONNECTED", "close 4500");
    }

    @Test
    void sendTimeLimitStillAppliesWhileTheCloseIsPending() throws Exception {
        // Limite de -1 ms : tout envoi en cours la dépasse, sans attendre l'horloge.
        startBlockedSend(-1, 1_000);
        session.close(CloseStatus.PROTOCOL_ERROR);
        assertThatThrownBy(() -> send("MESSAGE")).isInstanceOf(SessionLimitExceededException.class);
        session.close(CloseStatus.SESSION_NOT_RELIABLE);
        assertThat(wire).containsExactly("CONNECTED", "close 4500");
    }
}
