package com.storerunner.web;

import com.storerunner.auth.PublicEndpoint;
import java.time.Clock;
import java.time.Instant;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    public record HealthResponse(String status, Instant timestamp) {}

    private final Clock clock;

    public HealthController(Clock clock) {
        this.clock = clock;
    }

    @GetMapping("/api/v1/health")
    @PublicEndpoint
    HealthResponse health() {
        return new HealthResponse("UP", clock.instant());
    }
}
