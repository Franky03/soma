use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::oneshot;

struct TunnelInner {
    child: Option<Child>,
    url: Option<String>,
}

pub struct TunnelManager {
    inner: Mutex<TunnelInner>,
}

impl TunnelManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(TunnelInner {
                child: None,
                url: None,
            }),
        }
    }

    pub fn current_url(&self) -> Option<String> {
        self.inner.lock().unwrap().url.clone()
    }

    pub fn is_available() -> bool {
        find_cloudflared_binary().is_some()
    }

    pub async fn ensure_started(&self, port: u16) -> anyhow::Result<String> {
        if let Some(existing) = self.current_url() {
            return Ok(existing);
        }

        let bin = find_cloudflared_binary()
            .ok_or_else(|| anyhow::anyhow!("cloudflared not found (install with: brew install cloudflared)"))?;

        let mut cmd = Command::new(&bin);
        cmd.args([
            "tunnel",
            "--no-autoupdate",
            "--url",
            &format!("http://127.0.0.1:{}", port),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let mut child = cmd.spawn()?;

        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| anyhow::anyhow!("failed to capture cloudflared stderr"))?;

        let (tx, rx) = oneshot::channel::<String>();
        tokio::spawn(async move {
            let mut sender = Some(tx);
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(url) = extract_trycloudflare_url(&line) {
                    if let Some(s) = sender.take() {
                        let _ = s.send(url);
                    }
                }
            }
        });

        {
            let mut guard = self.inner.lock().unwrap();
            if let Some(mut old) = guard.child.take() {
                let _ = old.start_kill();
            }
            guard.child = Some(child);
        }

        match tokio::time::timeout(Duration::from_secs(15), rx).await {
            Ok(Ok(url)) => {
                let mut guard = self.inner.lock().unwrap();
                guard.url = Some(url.clone());
                Ok(url)
            }
            _ => {
                self.stop();
                Err(anyhow::anyhow!("timed out waiting for cloudflared tunnel URL"))
            }
        }
    }

    pub fn stop(&self) {
        let mut guard = self.inner.lock().unwrap();
        if let Some(mut child) = guard.child.take() {
            let _ = child.start_kill();
        }
        guard.url = None;
    }
}

fn extract_trycloudflare_url(line: &str) -> Option<String> {
    let idx = line.find("https://")?;
    let rest = &line[idx..];
    let end = rest
        .find(|c: char| c.is_whitespace() || c == '|' || c == '"' || c == '\'')
        .unwrap_or(rest.len());
    let candidate = &rest[..end];
    if candidate.contains(".trycloudflare.com") {
        Some(candidate.trim_end_matches('/').to_string())
    } else {
        None
    }
}

pub fn find_cloudflared_binary() -> Option<PathBuf> {
    #[cfg(not(windows))]
    {
        for c in ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared", "/usr/bin/cloudflared"] {
            let p = PathBuf::from(c);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    #[cfg(windows)]
    {
        for c in [
            r"C:\Program Files (x86)\cloudflared\cloudflared.exe",
            r"C:\Program Files\cloudflared\cloudflared.exe",
        ] {
            let p = PathBuf::from(c);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    #[cfg(windows)]
    let names = ["cloudflared.exe", "cloudflared"];
    #[cfg(not(windows))]
    let names = ["cloudflared"];

    crate::find_binary_in_path(&names)
}
