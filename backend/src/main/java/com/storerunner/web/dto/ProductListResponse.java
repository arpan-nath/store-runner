package com.storerunner.web.dto;

import java.util.List;

public record ProductListResponse(long storeId, List<ProductResponse> items) {}
