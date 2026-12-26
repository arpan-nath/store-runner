package com.storerunner.push;

/** JSON reçu par le service worker (§7). */
public record PushNotificationPayload(String title, String body, String url, long ticketId, String tag) {}
