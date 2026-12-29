-- Aligné sur docs/schema.sql. Doit rester valide sur MySQL 8 et sur H2 en mode MySQL.

-- ---------------------------------------------------------------------------
-- tickets.client_request_id : clé d'idempotence de POST /tickets (api-contract §4.6).
-- NULL pour les demandes sans clé : plusieurs NULL ne violent pas la contrainte unique.
--
-- La colonne existe déjà si la base a été créée avec docs/schema.sql (README) : l'ajout doit donc
-- être conditionnel. MySQL n'a pas ADD COLUMN IF NOT EXISTS, H2 n'a pas PREPARE ; d'où deux versions,
-- séparées par les commentaires /*!80000 ... */, que MySQL 8 exécute et que H2 ignore.
-- Garder les cinq chiffres : Flyway saute sans erreur les instructions écrites /*! ... */.
-- ---------------------------------------------------------------------------

-- MySQL uniquement.
/*!80000 SET @v5_ddl = IF(
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = 'tickets' AND column_name = 'client_request_id'),
  'DO 0',
  'ALTER TABLE tickets ADD COLUMN client_request_id VARCHAR(36) NULL, ADD CONSTRAINT uk_tickets_store_client_request UNIQUE (store_id, client_request_id)'
) */;
/*!80000 PREPARE v5_statement FROM @v5_ddl */;
/*!80000 EXECUTE v5_statement */;
/*!80000 DEALLOCATE PREPARE v5_statement */;

-- H2 uniquement : pour MySQL, chaque ALTER n'est que le contenu d'une chaîne affectée à une variable.
/*!80000 SET @v5_ignored = ' */
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(36) NULL
/*!80000 ' */;
/*!80000 SET @v5_ignored = ' */
ALTER TABLE tickets ADD CONSTRAINT IF NOT EXISTS uk_tickets_store_client_request UNIQUE (store_id, client_request_id)
/*!80000 ' */;

-- PREUVE NEGATIVE TEMPORAIRE : erreur SQL visible seulement par MySQL.
/*!80000 SELECT * FROM v5_table_inexistante_preuve */ ;
