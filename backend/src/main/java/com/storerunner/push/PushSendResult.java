package com.storerunner.push;

public enum PushSendResult {
    SENT,
    /** Web Push non configuré : rien n'a été envoyé. */
    SKIPPED,
    /** Le service push ne connaît plus l'abonnement (404 ou 410) : à supprimer. */
    GONE,
    /** Échec, peut-être passager : l'abonnement est conservé. */
    FAILED
}
