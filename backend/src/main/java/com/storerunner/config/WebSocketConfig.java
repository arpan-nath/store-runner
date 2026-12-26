package com.storerunner.config;

import com.storerunner.realtime.StompAuthInterceptor;
import com.storerunner.realtime.StompErrorHandler;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;

/** STOMP sur /ws, poussée serveur uniquement (§5). */
@Configuration(proxyBeanMethods = false)
@EnableWebSocketMessageBroker
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    private static final long[] HEARTBEAT = {10000, 10000};

    private final CorsProperties cors;
    private final ThreadPoolTaskScheduler heartbeatScheduler;
    private final StompAuthInterceptor authInterceptor;
    private final StompErrorHandler errorHandler;

    public WebSocketConfig(
            CorsProperties cors,
            @Qualifier("websocketHeartbeatScheduler") ThreadPoolTaskScheduler heartbeatScheduler,
            StompAuthInterceptor authInterceptor,
            StompErrorHandler errorHandler) {
        this.cors = cors;
        this.heartbeatScheduler = heartbeatScheduler;
        this.authInterceptor = authInterceptor;
        this.errorHandler = errorHandler;
    }

    /** Bean Spring : le contexte appelle {@code shutdown()} à l'arrêt, sans thread heartbeat orphelin. */
    @Bean
    static ThreadPoolTaskScheduler websocketHeartbeatScheduler() {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("ws-heartbeat-");
        scheduler.setDaemon(true);
        return scheduler;
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws").setAllowedOrigins(cors.origins());
        registry.addEndpoint("/ws").setAllowedOrigins(cors.origins()).withSockJS();
        registry.setErrorHandler(errorHandler);
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.enableSimpleBroker("/topic")
                .setHeartbeatValue(HEARTBEAT)
                .setTaskScheduler(heartbeatScheduler);
        // Sans cela, le pool d'envoi peut livrer INVENTORY_UPDATED avant TICKET_UPDATED (§5.5).
        registry.setPreservePublishOrder(true);
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(authInterceptor);
    }
}
