package com.storerunner.web;

import com.storerunner.auth.PublicEndpoint;
import com.storerunner.repository.StoreRepository;
import com.storerunner.web.dto.StoreListResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Liste publique : l'écran de connexion propose le magasin avant le PIN. */
@RestController
public class StoreController {

    private final StoreRepository stores;

    public StoreController(StoreRepository stores) {
        this.stores = stores;
    }

    @GetMapping("/api/v1/stores")
    @PublicEndpoint
    StoreListResponse stores() {
        return StoreListResponse.from(stores.findAllByOrderByCodeAsc());
    }
}
