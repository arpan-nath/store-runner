package com.storerunner.web.dto;

import java.util.List;

public record StaffListResponse(long storeId, List<StaffResponse> items) {}
