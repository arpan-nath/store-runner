package com.storerunner.web.dto;

import java.util.List;

public record TicketListResponse(long storeId, String status, List<TicketResponse> items) {}
