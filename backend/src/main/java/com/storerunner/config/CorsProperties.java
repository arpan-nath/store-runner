package com.storerunner.config;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("app.cors")
public record CorsProperties(
        @DefaultValue("http://localhost:3000") List<String> allowedOrigins,
        @DefaultValue({"GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"}) List<String> allowedMethods) {

    String[] origins() {
        return allowedOrigins.toArray(String[]::new);
    }
}
