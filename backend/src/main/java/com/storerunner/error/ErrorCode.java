package com.storerunner.error;

import org.springframework.http.HttpStatus;

/** Catalogue api-contract §1. */
public enum ErrorCode {
    VALIDATION_ERROR(HttpStatus.BAD_REQUEST),
    STORE_NOT_FOUND(HttpStatus.NOT_FOUND),
    PRODUCT_NOT_FOUND(HttpStatus.NOT_FOUND),
    VARIANT_NOT_FOUND(HttpStatus.NOT_FOUND),
    TICKET_NOT_FOUND(HttpStatus.NOT_FOUND),
    VARIANT_OUT_OF_STOCK(HttpStatus.CONFLICT),
    INVALID_TICKET_TRANSITION(HttpStatus.CONFLICT),
    ALTERNATIVE_INVALID(HttpStatus.CONFLICT),
    TICKET_ALREADY_RESOLVED(HttpStatus.CONFLICT),
    TICKET_CONFLICT(HttpStatus.CONFLICT),
    INTERNAL_ERROR(HttpStatus.INTERNAL_SERVER_ERROR);

    private final HttpStatus status;

    ErrorCode(HttpStatus status) {
        this.status = status;
    }

    public HttpStatus status() {
        return status;
    }
}
