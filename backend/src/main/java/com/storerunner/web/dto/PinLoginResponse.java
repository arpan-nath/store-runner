package com.storerunner.web.dto;

import java.time.Instant;

public record PinLoginResponse(String token, Instant expiresAt, AuthenticatedStaffResponse staff) {}
