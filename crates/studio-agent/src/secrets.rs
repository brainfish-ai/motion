//! API keys live in the OS keychain only. Nothing here serialises a key.

use crate::routing::ProviderConfig;
use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex;

pub const SERVICE: &str = "motion-studio";

#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

#[derive(Debug, thiserror::Error)]
#[error("keychain: {0}")]
pub struct SecretError(String);

pub trait SecretStore: Send + Sync {
    fn set(&self, account: &str, secret: &Secret) -> Result<(), SecretError>;
    fn get(&self, account: &str) -> Result<Option<Secret>, SecretError>;
    fn delete(&self, account: &str) -> Result<(), SecretError>;
}

/// Keys are bound to the endpoint host, so editing a provider URL can never
/// redirect an existing key to a different server.
pub fn account(provider: &ProviderConfig) -> String {
    let host = reqwest::Url::parse(&provider.base_url)
        .ok()
        .and_then(|u| {
            let host = u.host_str()?.to_string();
            Some(match u.port() {
                Some(port) => format!("{host}:{port}"),
                None => host,
            })
        })
        .unwrap_or_default();
    format!("{}@{host}", provider.id)
}

pub struct KeyringStore;

impl KeyringStore {
    fn entry(account: &str) -> Result<keyring::Entry, SecretError> {
        keyring::Entry::new(SERVICE, account).map_err(|e| SecretError(e.to_string()))
    }
}

impl SecretStore for KeyringStore {
    fn set(&self, account: &str, secret: &Secret) -> Result<(), SecretError> {
        Self::entry(account)?
            .set_password(secret.expose())
            .map_err(|e| SecretError(e.to_string()))
    }

    fn get(&self, account: &str) -> Result<Option<Secret>, SecretError> {
        match Self::entry(account)?.get_password() {
            Ok(value) => Ok(Some(Secret::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(SecretError(e.to_string())),
        }
    }

    fn delete(&self, account: &str) -> Result<(), SecretError> {
        match Self::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(SecretError(e.to_string())),
        }
    }
}

/// In-process store for tests.
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, Secret>>);

impl SecretStore for MemoryStore {
    fn set(&self, account: &str, secret: &Secret) -> Result<(), SecretError> {
        let mut map = self.0.lock().map_err(|e| SecretError(e.to_string()))?;
        map.insert(account.to_string(), secret.clone());
        Ok(())
    }

    fn get(&self, account: &str) -> Result<Option<Secret>, SecretError> {
        let map = self.0.lock().map_err(|e| SecretError(e.to_string()))?;
        Ok(map.get(account).cloned())
    }

    fn delete(&self, account: &str) -> Result<(), SecretError> {
        let mut map = self.0.lock().map_err(|e| SecretError(e.to_string()))?;
        map.remove(account);
        Ok(())
    }
}
