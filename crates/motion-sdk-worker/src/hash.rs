//! BLAKE3 content hashes of serialized values. Serialization is
//! deterministic (struct fields in declaration order, id-keyed maps sorted),
//! so equal content always hashes equal.

use serde::Serialize;

pub type Hash = [u8; 32];

/// Hash of `v`'s JSON, domain-separated by `tag`.
pub fn of<T: Serialize + ?Sized>(tag: &str, v: &T) -> Hash {
    let mut h = blake3::Hasher::new();
    h.update(tag.as_bytes());
    h.update(&[0]);
    serde_json::to_writer(&mut h, v).expect("scene values serialize");
    *h.finalize().as_bytes()
}

/// Incremental hash over several parts.
pub struct Builder(blake3::Hasher);

impl Builder {
    pub fn new(tag: &str) -> Self {
        let mut h = blake3::Hasher::new();
        h.update(tag.as_bytes());
        h.update(&[0]);
        Self(h)
    }

    pub fn bytes(&mut self, b: &[u8]) -> &mut Self {
        self.0.update(&(b.len() as u64).to_le_bytes());
        self.0.update(b);
        self
    }

    pub fn hash(&mut self, h: &Hash) -> &mut Self {
        self.0.update(h);
        self
    }

    pub fn finish(&self) -> Hash {
        *self.0.finalize().as_bytes()
    }
}

/// The first 16 hex digits, for responses and logs.
pub fn short(h: &Hash) -> String {
    h[..8].iter().map(|b| format!("{b:02x}")).collect()
}
