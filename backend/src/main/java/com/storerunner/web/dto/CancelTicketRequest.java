package com.storerunner.web.dto;

import jakarta.validation.constraints.Size;

public record CancelTicketRequest(@Size(max = 80, message = "80 caractères maximum") String associateName) {}
