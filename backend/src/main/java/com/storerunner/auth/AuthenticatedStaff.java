package com.storerunner.auth;

import com.storerunner.domain.StaffRole;
import java.security.Principal;

/** Membre authentifié, tel que décrit par les claims de son JWT. Injectable dans les contrôleurs. */
public record AuthenticatedStaff(long id, long storeId, String storeCode, String name, StaffRole role)
        implements Principal {

    /** Identifiant technique de session, pas un nom d'affichage. */
    @Override
    public String getName() {
        return Long.toString(id);
    }

    /** {@code provided} s'il est renseigné, sinon le nom du membre. */
    public String nameUnless(String provided) {
        return provided == null || provided.isBlank() ? name : provided;
    }
}
