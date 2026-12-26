package com.storerunner.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.storerunner.error.ApiException;
import com.storerunner.error.ErrorCode;
import com.storerunner.error.ErrorResponse;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.security.Principal;
import java.time.Clock;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.cors.CorsUtils;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

/**
 * Exige un JWT valide sur tout {@code /api/**}, routes inconnues comprises, sauf liste publique. Le
 * membre authentifié devient le {@code Principal} de la requête. {@code /ws} s'authentifie au CONNECT.
 */
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(JwtAuthenticationFilter.class);

    private static final Set<String> PUBLIC = Set.of(
            "GET /api/v1/health", "HEAD /api/v1/health",
            "GET /api/v1/stores", "HEAD /api/v1/stores",
            "POST /api/v1/auth/pin-login");

    private final TokenAuthenticator authenticator;
    private final ObjectMapper mapper;
    private final Clock clock;

    public JwtAuthenticationFilter(TokenAuthenticator authenticator, ObjectMapper mapper, Clock clock) {
        this.authenticator = authenticator;
        this.mapper = mapper;
        this.clock = clock;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        return !(path.equals("/api") || path.startsWith("/api/"))
                || CorsUtils.isPreFlightRequest(request)
                || PUBLIC.contains(request.getMethod() + " " + path);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        AuthenticatedStaff staff;
        try {
            staff = authenticator.authenticate(request.getHeader(HttpHeaders.AUTHORIZATION));
        } catch (ApiException e) {
            write(response, e.code(), e.getMessage());
            return;
        } catch (RuntimeException e) {
            log.error("Erreur non prévue pendant l'authentification", e);
            write(response, ErrorCode.INTERNAL_ERROR, "Erreur interne.");
            return;
        }
        chain.doFilter(new HttpServletRequestWrapper(request) {
            @Override
            public Principal getUserPrincipal() {
                return staff;
            }
        }, response);
    }

    /** GlobalExceptionHandler n'intervient pas ici : le filtre s'exécute avant Spring MVC. */
    private void write(HttpServletResponse response, ErrorCode code, String message) throws IOException {
        response.setStatus(code.status().value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        mapper.writeValue(response.getOutputStream(), new ErrorResponse(code.name(), message, clock.instant()));
    }
}
