package com.storerunner.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

@Configuration(proxyBeanMethods = false)
public class PushConfig {

    /**
     * Pool dédié, borné : un service push lent ne consomme ni les threads HTTP ni ceux de STOMP. File
     * pleine : l'envoi est refusé (et loggé), jamais exécuté par le thread de la requête.
     */
    @Bean
    ThreadPoolTaskExecutor pushExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(4);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(1000);
        executor.setThreadNamePrefix("web-push-");
        executor.setDaemon(true);
        return executor;
    }
}
