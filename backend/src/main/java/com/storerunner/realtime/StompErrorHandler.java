package com.storerunner.realtime;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import com.storerunner.error.ErrorResponse;
import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.stereotype.Component;
import org.springframework.util.MimeTypeUtils;
import org.springframework.web.socket.messaging.StompSubProtocolErrorHandler;

/** Trame ERROR : code d'erreur dans l'en-tête {@code message}, corps au format d'erreur REST (§1). */
@Component
public class StompErrorHandler extends StompSubProtocolErrorHandler {

    private static final Logger log = LoggerFactory.getLogger(StompErrorHandler.class);

    private final ObjectMapper mapper;
    private final Clock clock;

    public StompErrorHandler(ObjectMapper mapper, Clock clock) {
        this.mapper = mapper;
        this.clock = clock;
    }

    @Override
    public Message<byte[]> handleClientMessageProcessingError(Message<byte[]> clientMessage, Throwable ex) {
        if (NestedExceptionUtils.getMostSpecificCause(ex) instanceof ApiException e) {
            return error(e.code(), e.getMessage());
        }
        // Spring refuse lui-même toute trame envoyée avant CONNECT, sans passer par StompAuthInterceptor.
        if (ex instanceof IllegalStateException && clientMessage != null
                && SimpMessageHeaderAccessor.getUser(clientMessage.getHeaders()) == null) {
            return error(ErrorCode.UNAUTHORIZED, ApiException.unauthorized().getMessage());
        }
        log.warn("Trame STOMP non traitée", ex);
        return error(ErrorCode.INTERNAL_ERROR, "Erreur interne.");
    }

    private Message<byte[]> error(ErrorCode code, String message) {
        StompHeaderAccessor accessor = StompHeaderAccessor.create(StompCommand.ERROR);
        accessor.setMessage(code.name());
        accessor.setContentType(MimeTypeUtils.APPLICATION_JSON);
        accessor.setLeaveMutable(true);
        try {
            byte[] body = mapper.writeValueAsBytes(new ErrorResponse(code.name(), message, clock.instant()));
            return MessageBuilder.createMessage(body, accessor.getMessageHeaders());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
