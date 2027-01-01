//! Talks to the real OS keychain, so it is opt-in: `cargo test -p studio-agent --test keychain -- --ignored`.

use studio_agent::{KeyringStore, Secret, SecretStore};

#[test]
#[ignore = "needs an unlocked OS keychain"]
fn stores_reads_and_deletes_a_key() {
    let account = format!("test@localhost:{}", std::process::id());
    let store = KeyringStore;
    store.set(&account, &Secret::new("not-a-real-key")).unwrap();
    let read = store.get(&account).unwrap().expect("stored");
    assert_eq!(read.expose(), "not-a-real-key");
    store.delete(&account).unwrap();
    assert!(store.get(&account).unwrap().is_none());
}
