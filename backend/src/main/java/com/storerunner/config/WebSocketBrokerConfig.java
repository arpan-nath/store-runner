package com.storerunner.config;

import com.storerunner.realtime.FlushBeforeCloseSession;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.messaging.support.AbstractSubscribableChannel;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.config.annotation.DelegatingWebSocketMessageBrokerConfiguration;
import org.springframework.web.socket.messaging.SubProtocolWebSocketHandler;

/**
 * Remplace {@code @EnableWebSocketMessageBroker}, qui importe la classe parente telle quelle : c'est le point
 * d'extension prévu par Spring pour changer le décorateur de session. Les réglages restent dans {@link WebSocketConfig}.
 */
@Configuration(proxyBeanMethods = false)
public class WebSocketBrokerConfig extends DelegatingWebSocketMessageBrokerConfiguration {

    @Bean
    @Override
    public WebSocketHandler subProtocolWebSocketHandler(
            AbstractSubscribableChannel clientInboundChannel, AbstractSubscribableChannel clientOutboundChannel) {
        SubProtocolWebSocketHandler handler =
                new SubProtocolWebSocketHandler(clientInboundChannel, clientOutboundChannel) {
                    @Override
                    protected WebSocketSession decorateSession(WebSocketSession session) {
                        return new FlushBeforeCloseSession(session, getSendTimeLimit(), getSendBufferSizeLimit());
                    }
                };
        handler.setPhase(getPhase());
        return handler;
    }
}
