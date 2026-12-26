package com.storerunner.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "staff_members")
public class StaffMember {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long storeId;
    private String name;

    @Enumerated(EnumType.STRING)
    private StaffRole role;

    private String pinHash;

    @Column(name = "is_active")
    private boolean active;

    private Instant createdAt;
    private Instant updatedAt;

    protected StaffMember() {}

    public StaffMember(long storeId, String name, StaffRole role, String pinHash, Instant now) {
        this.storeId = storeId;
        this.createdAt = now;
        update(name, role, pinHash, true, now);
    }

    public final void update(String newName, StaffRole newRole, String newPinHash, boolean newActive, Instant now) {
        this.name = newName;
        this.role = newRole;
        this.pinHash = newPinHash;
        this.active = newActive;
        this.updatedAt = now;
    }

    public boolean isActiveManager() {
        return active && role == StaffRole.MANAGER;
    }

    public Long getId() {
        return id;
    }

    public Long getStoreId() {
        return storeId;
    }

    public String getName() {
        return name;
    }

    public StaffRole getRole() {
        return role;
    }

    public String getPinHash() {
        return pinHash;
    }

    public boolean isActive() {
        return active;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
