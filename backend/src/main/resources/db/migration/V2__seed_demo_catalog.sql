-- Catalogue de démonstration (magasin 1). Ruptures volontaires pour exercer le garde-fou stock.

INSERT INTO stores (id, code, name) VALUES
  (1, 'MTL-01', 'Carrefour Laval — Boutique Démo');

INSERT INTO products (id, store_id, sku, name, brand, category, image_url) VALUES
  (1,  1, 'NK-AIR-MAX-90',    'Air Max 90',               'Nike',         'chaussures',  'https://placehold.co/600x600?text=Air+Max+90'),
  (2,  1, 'AD-SAMBA-OG',      'Samba OG',                 'Adidas',       'chaussures',  'https://placehold.co/600x600?text=Samba+OG'),
  (3,  1, 'NB-574-CORE',      '574 Core',                 'New Balance',  'chaussures',  'https://placehold.co/600x600?text=574+Core'),
  (4,  1, 'DM-1460-SMOOTH',   '1460 Smooth',              'Dr. Martens',  'bottes',      'https://placehold.co/600x600?text=1460+Smooth'),
  (5,  1, 'TB-6IN-PREMIUM',   'Botte 6 pouces Premium',   'Timberland',   'bottes',      'https://placehold.co/600x600?text=6+pouces+Premium'),
  (6,  1, 'MK-JET-SET-TOTE',  'Jet Set Fourre-tout',      'Michael Kors', 'sacs',        'https://placehold.co/600x600?text=Jet+Set'),
  (7,  1, 'CO-TABBY-26',      'Tabby 26',                 'Coach',        'sacs',        'https://placehold.co/600x600?text=Tabby+26'),
  (8,  1, 'HS-LITTLE-AMER',   'Little America',           'Herschel',     'sacs-a-dos',  'https://placehold.co/600x600?text=Little+America'),
  (9,  1, 'NK-EVERYDAY-CREW', 'Chaussettes Everyday x3',  'Nike',         'accessoires', 'https://placehold.co/600x600?text=Everyday+x3'),
  (10, 1, 'CO-CEINTURE-SIG',  'Ceinture Signature',       'Coach',        'accessoires', 'https://placehold.co/600x600?text=Ceinture+Signature');

INSERT INTO product_variants
  (product_id, variant_sku, size, color, stock_quantity, is_available, location_code) VALUES
  -- Air Max 90
  (1, 'NK-AIR-MAX-90-75-BLK',  '7.5', 'Noir',  1, TRUE,  'A-12'),
  (1, 'NK-AIR-MAX-90-8-BLK',   '8',   'Noir',  2, TRUE,  'A-12'),
  (1, 'NK-AIR-MAX-90-85-BLK',  '8.5', 'Noir',  3, TRUE,  'A-13'),
  (1, 'NK-AIR-MAX-90-9-BLK',   '9',   'Noir',  0, FALSE, 'A-13'),
  (1, 'NK-AIR-MAX-90-10-BLK',  '10',  'Noir',  4, TRUE,  'A-14'),
  (1, 'NK-AIR-MAX-90-8-WHT',   '8',   'Blanc', 2, TRUE,  'A-15'),
  (1, 'NK-AIR-MAX-90-10-WHT',  '10',  'Blanc', 1, TRUE,  'A-15'),
  -- Samba OG
  (2, 'AD-SAMBA-OG-6-WHT',     '6',   'Blanc', 2, TRUE,  'A-20'),
  (2, 'AD-SAMBA-OG-75-WHT',    '7.5', 'Blanc', 5, TRUE,  'A-20'),
  (2, 'AD-SAMBA-OG-8-WHT',     '8',   'Blanc', 0, FALSE, 'A-21'),
  (2, 'AD-SAMBA-OG-9-WHT',     '9',   'Blanc', 3, TRUE,  'A-21'),
  (2, 'AD-SAMBA-OG-8-BLK',     '8',   'Noir',  2, TRUE,  'A-22'),
  (2, 'AD-SAMBA-OG-10-BLK',    '10',  'Noir',  1, TRUE,  'A-22'),
  -- 574 Core
  (3, 'NB-574-CORE-7-GRY',     '7',   'Gris',   2, TRUE, 'A-30'),
  (3, 'NB-574-CORE-85-GRY',    '8.5', 'Gris',   4, TRUE, 'A-30'),
  (3, 'NB-574-CORE-10-GRY',    '10',  'Gris',   2, TRUE, 'A-31'),
  (3, 'NB-574-CORE-9-NVY',     '9',   'Marine', 1, TRUE, 'A-32'),
  (3, 'NB-574-CORE-105-NVY',   '10.5','Marine', 2, TRUE, 'A-32'),
  -- 1460 Smooth (la pointure 8 est en stock mais retirée de la vente)
  (4, 'DM-1460-SMOOTH-6-BLK',  '6',   'Noir',         1, TRUE,  'B-04'),
  (4, 'DM-1460-SMOOTH-7-BLK',  '7',   'Noir',         2, TRUE,  'B-04'),
  (4, 'DM-1460-SMOOTH-8-BLK',  '8',   'Noir',         2, FALSE, 'B-05'),
  (4, 'DM-1460-SMOOTH-9-BLK',  '9',   'Noir',         1, TRUE,  'B-05'),
  (4, 'DM-1460-SMOOTH-8-CHR',  '8',   'Rouge cerise', 1, TRUE,  'B-06'),
  -- Botte 6 pouces Premium
  (5, 'TB-6IN-PREMIUM-8-WHE',  '8',   'Blé',  3, TRUE,  'B-10'),
  (5, 'TB-6IN-PREMIUM-9-WHE',  '9',   'Blé',  2, TRUE,  'B-10'),
  (5, 'TB-6IN-PREMIUM-10-WHE', '10',  'Blé',  0, FALSE, 'B-11'),
  (5, 'TB-6IN-PREMIUM-10-BLK', '10',  'Noir', 2, TRUE,  'B-11'),
  -- Jet Set Fourre-tout
  (6, 'MK-JET-SET-TOTE-U-BRN', 'Unique', 'Brun',  2, TRUE,  'C-08'),
  (6, 'MK-JET-SET-TOTE-U-BLK', 'Unique', 'Noir',  3, TRUE,  'C-08'),
  (6, 'MK-JET-SET-TOTE-U-VAN', 'Unique', 'Vanille', 0, FALSE, 'C-09'),
  -- Tabby 26
  (7, 'CO-TABBY-26-U-BLK',     'Unique', 'Noir',   1, TRUE, 'C-02'),
  (7, 'CO-TABBY-26-U-CHK',     'Unique', 'Craie',  2, TRUE, 'C-02'),
  (7, 'CO-TABBY-26-U-TAN',     'Unique', 'Caramel', 1, TRUE, 'C-03'),
  -- Little America
  (8, 'HS-LITTLE-AMER-M-BLK',  'M', 'Noir',   3, TRUE, 'C-14'),
  (8, 'HS-LITTLE-AMER-L-BLK',  'L', 'Noir',   2, TRUE, 'C-14'),
  (8, 'HS-LITTLE-AMER-M-NVY',  'M', 'Marine', 1, TRUE, 'C-15'),
  -- Chaussettes Everyday x3
  (9, 'NK-EVERYDAY-CREW-S-WHT', 'S', 'Blanc', 10, TRUE,  'D-01'),
  (9, 'NK-EVERYDAY-CREW-M-WHT', 'M', 'Blanc', 12, TRUE,  'D-01'),
  (9, 'NK-EVERYDAY-CREW-L-WHT', 'L', 'Blanc', 8,  TRUE,  'D-01'),
  (9, 'NK-EVERYDAY-CREW-M-BLK', 'M', 'Noir',  0,  FALSE, 'D-02'),
  -- Ceinture Signature
  (10, 'CO-CEINTURE-SIG-S-BRN', 'S', 'Brun', 2, TRUE, 'D-05'),
  (10, 'CO-CEINTURE-SIG-M-BRN', 'M', 'Brun', 3, TRUE, 'D-05'),
  (10, 'CO-CEINTURE-SIG-L-BLK', 'L', 'Noir', 1, TRUE, 'D-06');
