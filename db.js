const fs = require('fs');
const path = require('path');

const configuredPath = typeof process.env.DB_PATH === 'string' ? process.env.DB_PATH.trim() : '';
const DB_PATH = path.resolve(configuredPath || path.join(__dirname, 'indiestore.db'));
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

function logDriverFailure(driver, error) {
  const message = error && error.message ? error.message : String(error);
  console.error(`[database] ${driver} unavailable: ${message}`);
}

function createBetterSqliteAdapter(dbPath) {
  const BetterSqlite3 = require('better-sqlite3');
  const raw = new BetterSqlite3(dbPath);
  try {
    raw.pragma('foreign_keys = ON');
    if (fs.existsSync(`${dbPath}-wal`) || fs.existsSync(`${dbPath}-shm`)) {
      raw.pragma('wal_checkpoint(TRUNCATE)');
    }
    raw.pragma('journal_mode = WAL');
  } catch (error) {
    if (raw.open) raw.close();
    throw error;
  }
  return {
    driver: 'better-sqlite3',
    exec(sql) {
      return raw.exec(sql);
    },
    prepare(sql) {
      const statement = raw.prepare(sql);
      return {
        get(...params) {
          return statement.get(...params);
        },
        all(...params) {
          return statement.all(...params);
        },
        run(...params) {
          return statement.run(...params);
        }
      };
    },
    transaction(fn) {
      return raw.transaction(fn);
    },
    close() {
      if (raw.open) {
        try {
          raw.pragma('wal_checkpoint(TRUNCATE)');
        } catch (error) {
          console.error(`[database] WAL checkpoint failed: ${error.message}`);
        }
        raw.close();
      }
    }
  };
}

function createNodeSqliteAdapter(dbPath) {
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(dbPath);
  const walPath = `${dbPath}-wal`;
  const shmPath = `${dbPath}-shm`;
  try {
    raw.exec('PRAGMA foreign_keys = ON;');
    if (fs.existsSync(walPath) || fs.existsSync(shmPath)) {
      raw.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();
    }
    raw.exec('PRAGMA journal_mode = WAL;');
  } catch (error) {
    raw.close();
    throw error;
  }

  return {
    driver: 'node:sqlite',
    exec(sql) {
      return raw.exec(sql);
    },
    prepare(sql) {
      const statement = raw.prepare(sql);
      return {
        get(...params) {
          return statement.get(...params);
        },
        all(...params) {
          return statement.all(...params);
        },
        run(...params) {
          return statement.run(...params);
        }
      };
    },
    transaction(fn) {
      return (...args) => {
        raw.exec('BEGIN IMMEDIATE;');
        try {
          const result = fn(...args);
          raw.exec('COMMIT;');
          return result;
        } catch (error) {
          try {
            raw.exec('ROLLBACK;');
          } catch (rollbackError) {
            console.error(`[database] Rollback failed: ${rollbackError.message}`);
          }
          throw error;
        }
      };
    },
    close() {
      try {
        raw.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();
      } catch (error) {
        console.error(`[database] WAL checkpoint failed: ${error.message}`);
      }
      raw.close();
    }
  };
}

function createWasmAdapter(dbPath) {
  const { Database } = require('node-sqlite3-wasm');
  const raw = new Database(dbPath);
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('PRAGMA journal_mode = DELETE;');
  try {
    raw.exec('PRAGMA journal_mode = WAL;');
  } catch (error) {
    console.warn(`[database] WASM WAL mode unavailable; keeping DELETE mode: ${error.message}`);
  }

  function normalizeParams(params) {
    return params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  }

  return {
    driver: 'node-sqlite3-wasm',
    exec(sql) {
      return raw.exec(sql);
    },
    prepare(sql) {
      return {
        get(...params) {
          const rows = raw.all(sql, normalizeParams(params));
          return rows[0];
        },
        all(...params) {
          return raw.all(sql, normalizeParams(params));
        },
        run(...params) {
          raw.run(sql, normalizeParams(params));
          const meta = raw.all('SELECT last_insert_rowid() AS id, changes() AS changes')[0] || { id: 0, changes: 0 };
          return { lastInsertRowid: meta.id, changes: meta.changes };
        }
      };
    },
    transaction(fn) {
      return (...args) => {
        raw.exec('BEGIN IMMEDIATE TRANSACTION;');
        try {
          const result = fn(...args);
          raw.exec('COMMIT;');
          return result;
        } catch (error) {
          try {
            raw.exec('ROLLBACK;');
          } catch (rollbackError) {
            console.error(`[database] Rollback failed: ${rollbackError.message}`);
          }
          throw error;
        }
      };
    },
    close() {
      try {
        raw.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch (error) {
        console.error(`[database] WAL checkpoint unavailable for WASM driver: ${error.message}`);
      }
      raw.close();
    }
  };
}

function createDatabaseAdapter(dbPath) {
  const drivers = [
    ['better-sqlite3', createBetterSqliteAdapter],
    ['node:sqlite', createNodeSqliteAdapter],
    ['node-sqlite3-wasm', createWasmAdapter]
  ];
  const failures = [];

  for (const [name, createAdapter] of drivers) {
    try {
      return createAdapter(dbPath);
    } catch (error) {
      failures.push({ name, error });
      logDriverFailure(name, error);
    }
  }

  const summary = failures.map(({ name, error }) => `${name}: ${error.message}`).join('; ');
  throw new Error(`No SQLite driver could open ${dbPath}. ${summary}`);
}

const db = createDatabaseAdapter(DB_PATH);
let closed = false;
const closeDatabase = db.close;
db.close = function close() {
  if (closed) return;
  closed = true;
  closeDatabase.call(db);
};

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Oyuncu',
    developer_verified INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    developer TEXT NOT NULL,
    category TEXT NOT NULL,
    genre TEXT NOT NULL DEFAULT 'MACERA',
    rating REAL,
    is_indie INTEGER NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
    image_url TEXT,
    image_alt TEXT,
    description TEXT,
    onay_durumu INTEGER NOT NULL DEFAULT 1 CHECK (onay_durumu IN (0, 1)),
    minimum_requirements TEXT NOT NULL DEFAULT '',
    recommended_requirements TEXT NOT NULL DEFAULT '',
    developer_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (developer_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS game_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL,
    key_code TEXT NOT NULL UNIQUE,
    is_claimed INTEGER NOT NULL DEFAULT 0 CHECK (is_claimed IN (0, 1)),
    claimed_by INTEGER,
    claimed_at DATETIME,
    reserved_payment_id INTEGER,
    reserved_until DATETIME,
    FOREIGN KEY (game_id) REFERENCES games(id),
    FOREIGN KEY (claimed_by) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    game_id INTEGER NOT NULL,
    key_id INTEGER NOT NULL UNIQUE,
    price_paid REAL NOT NULL DEFAULT 0 CHECK (price_paid >= 0),
    payment_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (game_id) REFERENCES games(id),
    FOREIGN KEY (key_id) REFERENCES game_keys(id)
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    game_id INTEGER NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    feedback TEXT NOT NULL CHECK (length(feedback) BETWEEN 1 AND 1000),
    is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, game_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (game_id) REFERENCES games(id)
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    provider_session_id TEXT UNIQUE,
    checkout_url TEXT,
    amount REAL NOT NULL CHECK (amount >= 0),
    currency TEXT NOT NULL DEFAULT 'TRY',
    items_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    idempotency_key TEXT,
    request_hash TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);

function tableColumns(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
}

function addColumnIfMissing(table, column, definition) {
  if (!tableColumns(table).includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

addColumnIfMissing('users', 'developer_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('games', 'onay_durumu', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('games', 'minimum_requirements', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('games', 'recommended_requirements', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('games', 'developer_id', 'INTEGER REFERENCES users(id)');
addColumnIfMissing('games', 'created_at', 'DATETIME');
addColumnIfMissing('orders', 'payment_id', 'TEXT');
addColumnIfMissing('game_keys', 'reserved_payment_id', 'INTEGER');
addColumnIfMissing('game_keys', 'reserved_until', 'DATETIME');
addColumnIfMissing('payments', 'idempotency_key', 'TEXT');
addColumnIfMissing('payments', 'checkout_url', 'TEXT');
addColumnIfMissing('payments', 'request_hash', 'TEXT');

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_game_keys_available ON game_keys(game_id, is_claimed, id);
  CREATE INDEX IF NOT EXISTS idx_game_keys_reservation ON game_keys(reserved_payment_id, reserved_until);
  CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_games_approved ON games(onay_durumu, id);
  CREATE INDEX IF NOT EXISTS idx_reviews_game_visible ON reviews(game_id, is_visible, created_at DESC);
`);

const duplicateIdempotency = db.prepare(`
  SELECT user_id, idempotency_key FROM payments
  WHERE idempotency_key IS NOT NULL
  GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1 LIMIT 1
`).get();
if (!duplicateIdempotency) {
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency ON payments(user_id, idempotency_key);');
} else {
  console.error('[database] Existing duplicate payment idempotency keys detected; legacy rows were preserved.');
}

const duplicateKeys = db.prepare(`
  SELECT key_id FROM orders GROUP BY key_id HAVING COUNT(*) > 1 LIMIT 1
`).get();
if (!duplicateKeys) {
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_unique_key ON orders(key_id);');
} else {
  console.error('[database] Existing duplicate order key references detected; legacy rows were preserved.');
}

db.exec(`
  CREATE VIEW IF NOT EXISTS Kullanicilar AS
    SELECT id, username, email, password_hash, role, developer_verified, created_at FROM users;
  CREATE VIEW IF NOT EXISTS Oyunlar AS
    SELECT id, slug, title, developer, category, genre, rating, is_indie, price,
      image_url, image_alt, description, onay_durumu, minimum_requirements,
      recommended_requirements, developer_id, created_at FROM games;
  CREATE VIEW IF NOT EXISTS Oyun_Anahtarlari AS
    SELECT id, game_id, key_code, is_claimed, claimed_by, claimed_at,
      reserved_payment_id, reserved_until FROM game_keys;
  CREATE VIEW IF NOT EXISTS Yorumlar_Puanlar AS
    SELECT id, user_id, game_id, rating, feedback, is_visible, created_at FROM reviews;
`);

const countRow = db.prepare('SELECT COUNT(*) AS total FROM games').get();
if (Number(countRow && countRow.total || 0) === 0) {
  const insertGame = db.prepare(`
    INSERT INTO games (
      slug, title, developer, category, genre, rating, is_indie, price, image_url, image_alt, description, onay_durumu
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const insertKey = db.prepare('INSERT OR IGNORE INTO game_keys (game_id, key_code) VALUES (?, ?)');
  const sampleGames = [
    ['shadows-of-pixel', 'Shadows of Pixel', 'PixelForge', 'adventure', 'ROL YAPMA', 4.8, 1, 249, 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=900&q=85', 'Renkli retro oyun konsolları', 'Piksel sanatın içinden yükselen, unutulmaz bir macera.'],
    ['quantum-maze', 'Quantum Maze', 'Luna Works', 'adventure', 'BULMACA · MACERA', 4.7, 1, 179, 'https://images.unsplash.com/photo-1498736297812-3a08021f206f?auto=format&fit=crop&w=900&q=85', 'Karanlık bir salonda yan yana duran arcade makineleri', 'Her adımda kuralları değişen bir boyut bulmacası.'],
    ['empire-builder-mini', 'Empire Builder Mini', 'Kuro Studio', 'strategy', 'STRATEJİ', 4.6, 1, 319, 'https://images.unsplash.com/photo-1511512578047-dfb367046420?auto=format&fit=crop&w=900&q=85', 'Karanlık bir salonda sıralı arcade makineleri', 'Küçük bir yerleşimden kendi imparatorluğuna.'],
    ['cyber-strike-force', 'Cyber Strike Force', 'Aether Labs', 'action', 'AKSİYON', 4.5, 0, 599, 'https://images.unsplash.com/photo-1601042879364-f3947d3f9c16?auto=format&fit=crop&w=900&q=85', 'Yağmurlu bir gecede neon ışıklı şehir sokağı', 'Takımını kur, geleceği kurtar.'],
    ['nitro-velocity', 'Nitro Velocity', 'Apex Drive', 'action', 'YARIŞ', 4.4, 0, 429, 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=900&q=85', 'Gün batımında sportif bir otomobil', 'Gece şehri, son sürat ve sen.'],
    ['wilderness-survival', 'Wilderness Survival', 'NorthPeak', 'adventure', 'HAYATTA KALMA', 4.6, 0, 489, 'https://images.unsplash.com/photo-1472396961693-142e6e269027?auto=format&fit=crop&w=900&q=85', 'Ormanlık arazide geyikler ve dağlar', 'Doğada tek başına. Hazır mısın?'],
    ['stellar-explorer', 'Stellar Explorer', 'Orbit Soft', 'adventure', 'KEŞİF', 4.9, 0, 699, 'https://images.unsplash.com/photo-1462332420958-a05d1e002413?auto=format&fit=crop&w=900&q=85', 'Renkli yıldız bulutsularıyla dolu uzay', 'Galaksinin ucunda yeni bir başlangıç.']
  ];
  const seed = db.transaction((items) => {
    items.forEach((game, index) => {
      const info = insertGame.run(...game);
      const gameId = Number(info.lastInsertRowid);
      for (let i = 1; i <= 5; i++) {
        insertKey.run(gameId, `INDIE-${game[0].slice(0, 4).toUpperCase()}-${gameId}${index}-K${i}-${1000 + index * 100 + i}`);
      }
    });
  });
  seed(sampleGames);
}

module.exports = db;
