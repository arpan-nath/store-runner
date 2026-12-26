-- Store Runner — schéma MySQL 8
-- Idempotent : réexécutable sans erreur (CREATE DATABASE/TABLE IF NOT EXISTS).
-- Les index sont déclarés dans CREATE TABLE pour rester idempotents sur MySQL 8
-- (CREATE INDEX IF NOT EXISTS n'est pas disponible).
--
-- Convention : snake_case en base. Le contrat REST / WebSocket expose les mêmes
-- champs en camelCase (store_id → storeId). Voir docs/api-contract.md.
-- Horodatages DATETIME(3) : UTC. Session : SET time_zone = '+00:00'.
-- ticket_number : alloué sous verrou de la ligne stores (voir api-contract §2.4).
-- tickets.store_id vs variante : contrôle applicatif (pas de FK composite).
--
-- Application :
--   mysql -u root -p < docs/schema.sql

CREATE DATABASE IF NOT EXISTS store_runner
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE store_runner;

-- ---------------------------------------------------------------------------
-- stores
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stores (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code        VARCHAR(32)     NOT NULL,
  name        VARCHAR(120)    NOT NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_stores_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- products
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store_id    BIGINT UNSIGNED NOT NULL,
  sku         VARCHAR(64)     NOT NULL,
  name        VARCHAR(180)    NOT NULL,
  brand       VARCHAR(120)    NOT NULL,
  category    VARCHAR(80)     NOT NULL,
  image_url   VARCHAR(512)    NULL,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_products_store_sku (store_id, sku),
  KEY idx_products_store_category (store_id, category),
  KEY idx_products_store_name (store_id, name),
  CONSTRAINT fk_products_store
    FOREIGN KEY (store_id) REFERENCES stores (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- product_variants
-- Garde-fou stock : une variante est demandable ssi
--   stock_quantity > 0 AND is_available = TRUE
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_variants (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id      BIGINT UNSIGNED NOT NULL,
  variant_sku     VARCHAR(80)     NOT NULL,
  size            VARCHAR(32)     NOT NULL,
  color           VARCHAR(64)     NOT NULL,
  stock_quantity  INT             NOT NULL DEFAULT 0,
  is_available    BOOLEAN         NOT NULL DEFAULT TRUE,
  location_code   VARCHAR(32)     NULL,
  updated_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                  ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_variants_product_sku (product_id, variant_sku),
  UNIQUE KEY uk_variants_product_size_color (product_id, size, color),
  KEY idx_variants_alternatives (product_id, is_available, stock_quantity),
  CONSTRAINT chk_variants_stock_quantity CHECK (stock_quantity >= 0),
  CONSTRAINT fk_variants_product
    FOREIGN KEY (product_id) REFERENCES products (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- tickets
-- File KDS : INDEX (store_id, status, created_at)
-- ticket_number : séquence monotone par magasin (affichage KDS),
-- allouée dans la transaction de création sous SELECT ... FOR UPDATE sur stores.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tickets (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store_id                BIGINT UNSIGNED NOT NULL,
  ticket_number           INT UNSIGNED    NOT NULL,
  requested_variant_id    BIGINT UNSIGNED NOT NULL,
  alternative_variant_id  BIGINT UNSIGNED NULL,
  associate_name          VARCHAR(80)     NOT NULL,
  zone_label              VARCHAR(80)     NOT NULL,
  status                  ENUM(
                            'PENDING',
                            'FOUND',
                            'OUT_OF_STOCK',
                            'ALTERNATIVE_PROPOSED',
                            'ALTERNATIVE_ACCEPTED',
                            'ALTERNATIVE_DECLINED',
                            'COMPLETED',
                            'CANCELLED'
                          ) NOT NULL DEFAULT 'PENDING',
  runner_name             VARCHAR(80)     NULL,
  created_at              DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at              DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                          ON UPDATE CURRENT_TIMESTAMP(3),
  resolved_at             DATETIME(3)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_tickets_store_number (store_id, ticket_number),
  KEY idx_tickets_kds_queue (store_id, status, created_at),
  KEY idx_tickets_requested_variant (requested_variant_id),
  KEY idx_tickets_alternative_variant (alternative_variant_id),
  CONSTRAINT fk_tickets_store
    FOREIGN KEY (store_id) REFERENCES stores (id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_tickets_requested_variant
    FOREIGN KEY (requested_variant_id) REFERENCES product_variants (id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_tickets_alternative_variant
    FOREIGN KEY (alternative_variant_id) REFERENCES product_variants (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
