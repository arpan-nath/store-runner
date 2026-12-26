package com.storerunner.repository;

import java.util.Locale;
import org.springframework.dao.DataIntegrityViolationException;

/**
 * Reconnaît une contrainte d'unicité violée. Les services contrôlent l'unicité avant d'écrire ; il reste
 * les égalités propres à la collation MySQL (accents : « Zoé » = « Zoe »), que seule la base détecte.
 */
public final class UniqueConstraints {

    private UniqueConstraints() {}

    public static boolean isViolated(DataIntegrityViolationException e, String constraintPrefix) {
        String cause = String.valueOf(e.getMostSpecificCause().getMessage());
        return cause.toLowerCase(Locale.ROOT).contains(constraintPrefix);
    }
}
