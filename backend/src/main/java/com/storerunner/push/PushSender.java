package com.storerunner.push;

import com.storerunner.domain.PushSubscription;

/** Envoi d'une notification à un abonné. Bloquant : à appeler hors des threads de requête. */
public interface PushSender {

    PushSendResult send(PushSubscription subscription, PushNotificationPayload payload);
}
