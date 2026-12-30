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
-- client_request_id : clé d'idempotence de la création (UUID du téléphone, en minuscules),
-- NULL si la demande n'en portait pas.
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
  client_request_id       VARCHAR(36)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_tickets_store_number (store_id, ticket_number),
  UNIQUE KEY uk_tickets_store_client_request (store_id, client_request_id),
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

-- ---------------------------------------------------------------------------
-- staff_members
-- Équipe de chaque magasin. Le PIN (4 à 6 chiffres) n'est stocké que haché (BCrypt).
-- Unicité du PIN parmi les membres actifs d'un magasin : contrôle applicatif.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_members (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store_id    BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(80)     NOT NULL,
  role        ENUM('ASSOCIATE', 'RUNNER', 'MANAGER') NOT NULL,
  pin_hash    VARCHAR(255)    NOT NULL,
  is_active   BOOLEAN         NOT NULL DEFAULT TRUE,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                              ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_staff_store_name (store_id, name),
  KEY idx_staff_store_active (store_id, is_active),
  CONSTRAINT fk_staff_members_store
    FOREIGN KEY (store_id) REFERENCES stores (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Données de démonstration : magasin LAV-01 et équipes (migration V4).
-- Identifiants explicites : la migration V2 insère ensuite MTL-01 (id 1) et ses produits (id 1 à 10),
-- qui doivent rester libres. L'équipe de MTL-01 n'est insérée que si ce magasin existe déjà ;
-- sinon, la migration V4 s'en charge au démarrage de l'application.
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO stores (id, code, name) VALUES (2, 'LAV-01', 'Carrefour Laval');

INSERT IGNORE INTO products (id, store_id, sku, name, brand, category, image_url)
SELECT 11, s.id, 'AD-GAZELLE', 'Gazelle', 'Adidas', 'chaussures', 'https://placehold.co/600x600?text=Gazelle'
FROM stores s WHERE s.code = 'LAV-01';

INSERT IGNORE INTO products (id, store_id, sku, name, brand, category, image_url)
SELECT 12, s.id, 'LV-TRUCKER', 'Veste Trucker', 'Levi''s', 'vestes', 'https://placehold.co/600x600?text=Trucker'
FROM stores s WHERE s.code = 'LAV-01';

INSERT IGNORE INTO product_variants
  (product_id, variant_sku, size, color, stock_quantity, is_available, location_code)
SELECT p.id, d.variant_sku, d.size, d.color, d.stock_quantity, d.is_available, d.location_code
FROM products p
JOIN stores s ON s.id = p.store_id
CROSS JOIN (
  SELECT 'AD-GAZELLE-7-BLU' AS variant_sku, '7' AS size, 'Bleu' AS color,
         3 AS stock_quantity, TRUE AS is_available, 'L-01' AS location_code
  UNION ALL SELECT 'AD-GAZELLE-8-BLU', '8', 'Bleu', 2, TRUE, 'L-01'
  UNION ALL SELECT 'AD-GAZELLE-9-BLU', '9', 'Bleu', 0, FALSE, 'L-02'
) d
WHERE s.code = 'LAV-01' AND p.sku = 'AD-GAZELLE';

INSERT IGNORE INTO product_variants
  (product_id, variant_sku, size, color, stock_quantity, is_available, location_code)
SELECT p.id, d.variant_sku, d.size, d.color, d.stock_quantity, d.is_available, d.location_code
FROM products p
JOIN stores s ON s.id = p.store_id
CROSS JOIN (
  SELECT 'LV-TRUCKER-S-DNM' AS variant_sku, 'S' AS size, 'Denim' AS color,
         1 AS stock_quantity, TRUE AS is_available, 'L-10' AS location_code
  UNION ALL SELECT 'LV-TRUCKER-M-DNM', 'M', 'Denim', 4, TRUE, 'L-10'
  UNION ALL SELECT 'LV-TRUCKER-L-DNM', 'L', 'Denim', 2, TRUE, 'L-11'
) d
WHERE s.code = 'LAV-01' AND p.sku = 'LV-TRUCKER';

-- PIN de démonstration : associé 1111, runner 2222, manager 9999. À changer hors démo.
INSERT IGNORE INTO staff_members (store_id, name, role, pin_hash)
SELECT s.id, 'Camille', 'ASSOCIATE', '$2a$10$TvavCHO2fMnmu8E8fWeqx.aumHJlF6wYLzSwEbLKLZtuzAt3OzO3e'
FROM stores s WHERE s.code = 'MTL-01';
INSERT IGNORE INTO staff_members (store_id, name, role, pin_hash)
SELECT s.id, 'Alex', 'RUNNER', '$2a$10$VjIhRGKqIiQKiDlL3ra/ZOMy0wJIWnjwbwggHOB0nroKziv0tEAVe'
FROM stores s WHERE s.code = 'MTL-01';
INSERT IGNORE INTO staff_members (store_id, name, role, pin_hash)
SELECT s.id, 'Arpan', 'MANAGER', '$2a$10$ziPBYcyfy.XgWrhLzC0NJO6TapugBUnolbznbYjX4VcsHcMRuMiny'
FROM stores s WHERE s.code = 'MTL-01';

INSERT IGNORE INTO staff_members (store_id, name, role, pin_hash)
SELECT s.id, 'Lina', 'ASSOCIATE', '$2a$10$32JahyG8S59/gZLtRoJCye7nIn9YNuuCKkkfjhaKyqTsg3ovI6/Wq'
FROM stores s WHERE s.code = 'LAV-01';
INSERT IGNORE INTO staff_members (store_id, name, role, pin_hash)
SELECT s.id, 'Sam', 'RUNNER', '$2a$10$3HgDxBgEsESe/63ZQe/YVuOvKhuyR7B4QqryVraoZgQ72YeqDFmBu'
FROM stores s WHERE s.code = 'LAV-01';
INSERT IGNORE INTO staff_members (store_id, name, role, pin_hash)
SELECT s.id, 'Arpan', 'MANAGER', '$2a$10$3wNBB8zneevucb.6uXK3q.UnA4UX./YoW9G/BdXeRM.KgMAvAdtyi'
FROM stores s WHERE s.code = 'LAV-01';
