package com.storerunner.web;

import com.storerunner.auth.AllowedRoles;
import com.storerunner.auth.AuthenticatedStaff;
import com.storerunner.domain.StaffRole;
import com.storerunner.service.StoreStatsService;
import com.storerunner.web.dto.StoreStatsResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class StoreStatsController {

    private final StoreStatsService stats;

    public StoreStatsController(StoreStatsService stats) {
        this.stats = stats;
    }

    @GetMapping("/api/v1/stores/{storeId}/stats/today")
    @AllowedRoles({StaffRole.ASSOCIATE, StaffRole.RUNNER})
    StoreStatsResponse today(AuthenticatedStaff staff, @PathVariable long storeId) {
        return stats.today(staff, storeId);
    }
}
