package com.storerunner.auth;

import com.storerunner.domain.StaffRole;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** Rôles admis en plus de MANAGER. Sans annotation, un endpoint est réservé à MANAGER. */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface AllowedRoles {
    StaffRole[] value();
}
