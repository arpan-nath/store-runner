-- Aligné sur docs/schema.sql. Doit rester valide sur MySQL 8 et sur H2 en mode MySQL.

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
-- Données de démonstration : second magasin et équipes. Rejouable sans doublon.
-- Les magasins sont désignés par leur code : leurs identifiants dépendent de la base.
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO stores (code, name) VALUES ('LAV-01', 'Carrefour Laval');

INSERT IGNORE INTO products (store_id, sku, name, brand, category, image_url)
SELECT s.id, 'AD-GAZELLE', 'Gazelle', 'Adidas', 'chaussures', 'https://placehold.co/600x600?text=Gazelle'
FROM stores s WHERE s.code = 'LAV-01';

INSERT IGNORE INTO products (store_id, sku, name, brand, category, image_url)
SELECT s.id, 'LV-TRUCKER', 'Veste Trucker', 'Levi''s', 'vestes', 'https://placehold.co/600x600?text=Trucker'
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
