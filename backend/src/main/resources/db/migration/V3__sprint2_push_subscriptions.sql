-- Aligné sur docs/schema.sql. Doit rester valide sur MySQL 8 et sur H2 en mode MySQL.

-- ---------------------------------------------------------------------------
-- push_subscriptions
-- Abonnements Web Push : un par navigateur, identifié par son endpoint.
-- subscriber_name NULL : l'appareil reçoit les notifications de tous les associés.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store_id         BIGINT UNSIGNED NOT NULL,
  role             ENUM('RUNNER', 'ASSOCIATE') NOT NULL,
  subscriber_name  VARCHAR(80)     NULL,
  endpoint         VARCHAR(512)    NOT NULL,
  p256dh           VARCHAR(255)    NOT NULL,
  auth             VARCHAR(255)    NOT NULL,
  created_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                   ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_push_subscriptions_endpoint (endpoint),
  KEY idx_push_subscriptions_store_role (store_id, role),
  CONSTRAINT fk_push_subscriptions_store
    FOREIGN KEY (store_id) REFERENCES stores (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
