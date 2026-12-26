package com.storerunner.auth;

import com.storerunner.error.ApiException;
import com.storerunner.repository.StoreRepository;
import org.springframework.stereotype.Component;

/** Cloisonnement : un membre n'agit que sur le magasin de son JWT, quel que soit son rôle. */
@Component
public class StoreAccess {

    private final StoreRepository stores;

    public StoreAccess(StoreRepository stores) {
        this.stores = stores;
    }

    /** Magasin désigné par la requête : 404 s'il n'existe pas, 403 si c'est celui d'un autre. */
    public void requireStore(AuthenticatedStaff staff, long storeId) {
        if (staff.storeId() != storeId && !stores.existsById(storeId)) {
            throw ApiException.storeNotFound(storeId);
        }
        requireOwned(staff, storeId);
    }

    /** Magasin d'une entité déjà résolue. */
    public void requireOwned(AuthenticatedStaff staff, long ownerStoreId) {
        if (staff.storeId() != ownerStoreId) {
            throw ApiException.forbidden("Cette ressource appartient à un autre magasin.");
        }
    }
}
