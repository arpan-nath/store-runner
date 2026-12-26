package com.storerunner.web.dto;

import java.util.List;

public record AlternativesResponse(long productId, long excludeVariantId, List<VariantResponse> items) {}
