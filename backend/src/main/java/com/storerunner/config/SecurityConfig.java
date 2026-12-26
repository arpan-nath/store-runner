package com.storerunner.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.storerunner.auth.JwtAuthenticationFilter;
import com.storerunner.auth.TokenAuthenticator;
import java.time.Clock;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

/** CORS puis JWT, avant Spring MVC. */
@Configuration(proxyBeanMethods = false)
public class SecurityConfig {

    @Bean
    PasswordEncoder pinEncoder() {
        return new BCryptPasswordEncoder();
    }

    /**
     * Un filtre plutôt que la configuration CORS de Spring MVC : les 401 émis avant MVC doivent aussi
     * porter les en-têtes CORS, sinon le navigateur les masque au frontend.
     */
    @Bean
    FilterRegistrationBean<CorsFilter> corsFilter(CorsProperties properties) {
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(properties.allowedOrigins());
        cors.setAllowedMethods(properties.allowedMethods());
        // Tous les en-têtes, dont Authorization, et la durée de cache par défaut.
        cors.applyPermitDefaultValues();
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        FilterRegistrationBean<CorsFilter> registration = new FilterRegistrationBean<>(new CorsFilter(source));
        registration.setOrder(1);
        return registration;
    }

    @Bean
    FilterRegistrationBean<JwtAuthenticationFilter> jwtFilter(
            TokenAuthenticator authenticator, ObjectMapper mapper, Clock clock) {
        FilterRegistrationBean<JwtAuthenticationFilter> registration =
                new FilterRegistrationBean<>(new JwtAuthenticationFilter(authenticator, mapper, clock));
        registration.setOrder(2);
        return registration;
    }
}
