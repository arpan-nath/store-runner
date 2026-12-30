-- Aligné sur docs/schema.sql. Doit rester valide sur MySQL 8 et sur H2 en mode MySQL.

-- ---------------------------------------------------------------------------
-- cancelled_client_requests
-- Demandes annulées avant d'arriver au serveur (api-contract §4.22) : POST /tickets refuse ces clés.
-- Lue et écrite sous le verrou de la ligne stores, comme tickets.client_request_id.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cancelled_client_requests (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store_id           BIGINT UNSIGNED NOT NULL,
  client_request_id  VARCHAR(36)     NOT NULL,
  cancelled_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_cancelled_client_requests_store_key (store_id, client_request_id),
  CONSTRAINT fk_cancelled_client_requests_store
    FOREIGN KEY (store_id) REFERENCES stores (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
