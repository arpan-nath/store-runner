package com.storerunner.web.dto;

import com.storerunner.domain.Store;
import java.util.List;

public record StoreListResponse(List<Item> items) {

    public record Item(long id, String code, String name) {}

    public static StoreListResponse from(List<Store> stores) {
        return new StoreListResponse(
                stores.stream().map(s -> new Item(s.getId(), s.getCode(), s.getName())).toList());
    }
}
