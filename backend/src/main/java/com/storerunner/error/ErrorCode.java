package com.storerunner.error;

import org.springframework.http.HttpStatus;

/** Catalogue api-contract §1. */
public enum ErrorCode {
    VALIDATION_ERROR(HttpStatus.BAD_REQUEST),
    UNAUTHORIZED(HttpStatus.UNAUTHORIZED),
    INVALID_CREDENTIALS(HttpStatus.UNAUTHORIZED),
    FORBIDDEN(HttpStatus.FORBIDDEN),
    STORE_NOT_FOUND(HttpStatus.NOT_FOUND),
    PRODUCT_NOT_FOUND(HttpStatus.NOT_FOUND),
    VARIANT_NOT_FOUND(HttpStatus.NOT_FOUND),
    TICKET_NOT_FOUND(HttpStatus.NOT_FOUND),
    STAFF_NOT_FOUND(HttpStatus.NOT_FOUND),
    VARIANT_OUT_OF_STOCK(HttpStatus.CONFLICT),
    INVALID_TICKET_TRANSITION(HttpStatus.CONFLICT),
    ALTERNATIVE_INVALID(HttpStatus.CONFLICT),
    TICKET_ALREADY_RESOLVED(HttpStatus.CONFLICT),
    TICKET_CONFLICT(HttpStatus.CONFLICT),
    TICKET_ALREADY_CLAIMED(HttpStatus.CONFLICT),
    IDEMPOTENCY_KEY_REUSED(HttpStatus.CONFLICT),
    REQUEST_CANCELLED(HttpStatus.CONFLICT),
    STAFF_NAME_EXISTS(HttpStatus.CONFLICT),
    PIN_ALREADY_IN_USE(HttpStatus.CONFLICT),
    LAST_MANAGER_REQUIRED(HttpStatus.CONFLICT),
    PRODUCT_SKU_EXISTS(HttpStatus.CONFLICT),
    VARIANT_CONFLICT(HttpStatus.CONFLICT),
    RATE_LIMITED(HttpStatus.TOO_MANY_REQUESTS),
    INTERNAL_ERROR(HttpStatus.INTERNAL_SERVER_ERROR);

    private final HttpStatus status;

    ErrorCode(HttpStatus status) {
        this.status = status;
    }

    public HttpStatus status() {
        return status;
    }
}
