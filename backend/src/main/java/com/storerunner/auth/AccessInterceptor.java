package com.storerunner.auth;

import com.storerunner.domain.StaffRole;
import com.storerunner.error.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Arrays;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Contrôle du rôle, avant la lecture du corps. Revérifie aussi l'authentification sur la méthode
 * réellement appelée : une URL mal interprétée par le filtre ne donne accès à rien.
 */
public class AccessInterceptor implements HandlerInterceptor {

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod method) || method.hasMethodAnnotation(PublicEndpoint.class)) {
            return true;
        }
        if (!(request.getUserPrincipal() instanceof AuthenticatedStaff staff)) {
            throw ApiException.unauthorized();
        }
        AllowedRoles allowed = method.getMethodAnnotation(AllowedRoles.class);
        if (staff.role() != StaffRole.MANAGER
                && (allowed == null || !Arrays.asList(allowed.value()).contains(staff.role()))) {
            throw ApiException.forbidden("Action non autorisée pour le rôle " + staff.role() + ".");
        }
        return true;
    }
}
