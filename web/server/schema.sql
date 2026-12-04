-- Tabulky appky 1se – vteřina videa každý den (na webu app.makuderovi.cz/1se).
-- Předpona onese_, protože databázi sdílí s dalšími appkami (hub_ = hubnutí, todo2_ = Todo, notes_ = Poznámky…).
-- Lokálně si je appka založí sama; na WEDOS se zakládají importem tohoto souboru v phpMyAdminu.
-- Všechny časy jsou v UTC, dny (day) jsou místní data.

-- Projekty: jeden pro každé dítě. orientation = výchozí formát sestřihu.
CREATE TABLE IF NOT EXISTS onese_projects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  color VARCHAR(16) NOT NULL DEFAULT '#c2185b',
  orientation VARCHAR(10) NOT NULL DEFAULT 'landscape',   -- landscape | portrait | square
  birth_date DATE NULL,                                    -- volitelně: věk do sestřihu
  sort_order INT NOT NULL DEFAULT 0,
  source_id VARCHAR(100) NULL,                             -- id projektu v 1SE (import se nezdvojí)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Vteřiny: krátké video (MP4) ve složce data/clips/, náhled (JPEG) v data/thumbs/. Z webu nepřístupné,
-- vydává je API po přihlášení. Na jeden den jich může být víc (pořadí position).
CREATE TABLE IF NOT EXISTS onese_clips (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NOT NULL,
  day DATE NOT NULL,
  position INT NOT NULL DEFAULT 0,
  file VARCHAR(80) NOT NULL,
  thumb VARCHAR(80) NULL,
  size INT NOT NULL,
  duration_ms INT NOT NULL,
  width INT NOT NULL,
  height INT NOT NULL,
  note VARCHAR(500) NULL,
  taken_at DATETIME NULL,                                  -- kdy bylo video natočené (pokud je známo)
  source VARCHAR(20) NOT NULL DEFAULT 'app',               -- app | 1se (import)
  source_id VARCHAR(100) NULL,                             -- id vteřiny v 1SE (import se nezdvojí)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,                                -- v koši (po 30 dnech se smaže i soubor)
  KEY ix_project_day (project_id, day),
  KEY ix_source (source, source_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Zařízení přihlášená k připomínkám (Web Push).
CREATE TABLE IF NOT EXISTS onese_push_subs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  endpoint_hash CHAR(64) NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh VARCHAR(200) NOT NULL,
  auth VARCHAR(100) NOT NULL,
  ua VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_ok DATETIME NULL,
  last_error VARCHAR(300) NULL,
  UNIQUE KEY uq_endpoint (endpoint_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Drobná nastavení appky (připomínka, klíče pro upozornění, ochrana přihlášení, poslední běh plánovače).
CREATE TABLE IF NOT EXISTS onese_kv (
  name VARCHAR(64) PRIMARY KEY,
  value MEDIUMTEXT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
