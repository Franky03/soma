use std::collections::HashMap;
use std::sync::Mutex;

use tokio::sync::broadcast;

use crate::models::PoolEvent;

pub struct Hub {
    channels: Mutex<HashMap<String, broadcast::Sender<PoolEvent>>>,
    waiters: Mutex<HashMap<(String, String), usize>>,
}

impl Hub {
    pub fn new() -> Self {
        Self {
            channels: Mutex::new(HashMap::new()),
            waiters: Mutex::new(HashMap::new()),
        }
    }

    pub fn subscribe(&self, slug: &str) -> broadcast::Receiver<PoolEvent> {
        let mut map = self.channels.lock().unwrap();
        let tx = map
            .entry(slug.to_string())
            .or_insert_with(|| broadcast::channel(256).0);
        tx.subscribe()
    }

    pub fn publish(&self, slug: &str, event: PoolEvent) {
        let map = self.channels.lock().unwrap();
        if let Some(tx) = map.get(slug) {
            let _ = tx.send(event);
        }
    }

    pub fn register_waiter(&self, slug: &str, handle: &str) -> usize {
        let mut map = self.waiters.lock().unwrap();
        let count = map
            .entry((slug.to_string(), handle.to_string()))
            .or_insert(0);
        *count += 1;
        *count
    }

    pub fn unregister_waiter(&self, slug: &str, handle: &str) -> usize {
        let mut map = self.waiters.lock().unwrap();
        let key = (slug.to_string(), handle.to_string());
        if let Some(count) = map.get_mut(&key) {
            if *count > 1 {
                *count -= 1;
                return *count;
            }
            map.remove(&key);
        }
        0
    }
}
