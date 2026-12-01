use crate::api::{ApiError, Result};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as BASE64};
use opaque_ke::{Ristretto255, ServerLogin, ServerSetup, TripleDh, ciphersuite::CipherSuite};
use rand::{RngCore, rngs::OsRng};
use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256, Sha512};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

pub struct Suite;

impl CipherSuite for Suite {
    type OprfCs = Ristretto255;
    type KeyExchange = TripleDh<Ristretto255, Sha512>;
    type Ksf = argon2::Argon2<'static>;
}

#[derive(Clone)]
pub struct State(pub Arc<Mutex<Store>>);

pub struct Store {
    pub db: Connection,
    pub setup: ServerSetup<Suite>,
    pub pending: HashMap<String, (i64, Pending)>,
    attempts: HashMap<String, (i64, u32)>,
    pub ttl: i64,
    attempt_limit: u32,
}

pub enum Pending {
    Register {
        username: String,
        id: String,
    },
    Login {
        id: Option<String>,
        epoch: i64,
        login: Box<ServerLogin<Suite>>,
    },
    Password {
        id: String,
        session: Vec<u8>,
    },
}

pub struct Account {
    pub id: String,
    pub username: String,
    pub session: Vec<u8>,
}

impl State {
    pub fn open(
        path: &str,
        ttl: u32,
        attempt_limit: u32,
    ) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        let mut db = Connection::open(path)?;
        db.execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;
             CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), setup BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS accounts (
                 id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, record BLOB NOT NULL,
                 key_version INTEGER NOT NULL, wrapped_dek TEXT NOT NULL,
                 version INTEGER NOT NULL, vault TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS sessions (
                 token_hash BLOB PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                 expires_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
             CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);",
        )?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let setup: Option<Vec<u8>> = tx
            .query_row("SELECT setup FROM settings WHERE id = 1", [], |r| r.get(0))
            .optional()?;
        let setup = match setup {
            Some(bytes) => ServerSetup::<Suite>::deserialize(&bytes)
                .map_err(|_| "Invalid stored OPAQUE setup")?,
            None => {
                let setup = ServerSetup::<Suite>::new(&mut OsRng);
                tx.execute(
                    "INSERT INTO settings VALUES (1, ?)",
                    [setup.serialize().as_slice()],
                )?;
                setup
            }
        };
        tx.commit()?;
        Ok(Self(Arc::new(Mutex::new(Store {
            db,
            setup,
            pending: HashMap::new(),
            attempts: HashMap::new(),
            ttl: ttl.into(),
            attempt_limit,
        }))))
    }
}

impl Store {
    pub fn authenticate(&self, token: &str) -> Result<Account> {
        let session = token_hash(token)?;
        self.db.query_row(
            "SELECT accounts.id, username FROM sessions JOIN accounts ON accounts.id = account_id
             WHERE token_hash = ? AND expires_at > ?",
            params![session, now()], |r| Ok(Account { id: r.get(0)?, username: r.get(1)?, session: session.clone() })
        ).optional()?.ok_or_else(ApiError::unauthorized)
    }

    pub fn add_pending(&mut self, pending: Pending) -> Result<String> {
        let now = now();
        self.pending.retain(|_, (expires, _)| *expires > now);
        if self.pending.len() >= 4096 {
            return Err(ApiError::limited());
        }
        let id = random_id();
        self.pending.insert(id.clone(), (now + 120, pending));
        Ok(id)
    }

    pub fn take_pending(&mut self, id: &str) -> Result<Pending> {
        self.pending
            .remove(id)
            .filter(|(expires, _)| *expires > now())
            .map(|(_, pending)| pending)
            .ok_or_else(ApiError::unauthorized)
    }

    pub fn rate_limit(&mut self, key: String) -> Result<()> {
        let now = now();
        self.attempts.retain(|_, (expires, _)| *expires > now);
        if self.attempts.len() >= 16_384 && !self.attempts.contains_key(&key) {
            return Err(ApiError::limited());
        }
        let entry = self.attempts.entry(key).or_insert((now + 60, 0));
        if entry.1 >= self.attempt_limit {
            return Err(ApiError::limited());
        }
        entry.1 += 1;
        Ok(())
    }
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn random_id() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    BASE64.encode(bytes)
}

pub fn token_hash(token: &str) -> Result<Vec<u8>> {
    let bytes = BASE64.decode(token).map_err(|_| ApiError::unauthorized())?;
    if bytes.len() != 32 {
        return Err(ApiError::unauthorized());
    }
    Ok(Sha256::digest(bytes).to_vec())
}
