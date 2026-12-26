package com.storerunner.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.support.AbstractMessageChannel;
import org.springframework.messaging.support.ChannelInterceptor;

/** Enregistre, dans l'ordre, ce qui est réellement envoyé au broker STOMP (JSON sérialisé). */
@TestComponent
public class EventRecorder implements ChannelInterceptor {

    public record Recorded(String destination, JsonNode body) {
        public String type() {
            return body.get("type").asText();
        }
    }

    private final List<Recorded> events = new CopyOnWriteArrayList<>();
    private final ObjectMapper mapper;

    public EventRecorder(@Qualifier("brokerChannel") AbstractMessageChannel channel, ObjectMapper mapper) {
        this.mapper = mapper;
        channel.addInterceptor(this);
    }

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        String destination = SimpMessageHeaderAccessor.getDestination(message.getHeaders());
        if (destination != null && message.getPayload() instanceof byte[] payload) {
            try {
                events.add(new Recorded(destination, mapper.readTree(payload)));
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
        return message;
    }

    public List<Recorded> forStore(long storeId) {
        return events.stream()
                .filter(e -> e.destination().startsWith("/topic/stores/" + storeId + "/"))
                .toList();
    }

    public List<String> typesForStore(long storeId) {
        return forStore(storeId).stream().map(Recorded::type).toList();
    }

    public void clear() {
        events.clear();
    }
}
