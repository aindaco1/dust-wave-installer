#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod updates;

#[cfg(any(
    test,
    all(
        dustwave_siri_preview,
        target_os = "macos",
        target_arch = "aarch64",
        debug_assertions
    )
))]
#[path = "../siri/Setup.rs"]
mod siri_setup;

use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{webview::NewWindowResponse, Manager, Url, WebviewUrl, WebviewWindowBuilder};

struct Service(Mutex<Option<Sidecar>>);

struct Sidecar {
    child: Child,
    replies: mpsc::Receiver<String>,
    request_id: u64,
}

impl Sidecar {
    fn reserve_update(&mut self) -> bool {
        self.request_id += 1;
        let id = self.request_id;
        let Some(input) = self.child.stdin.as_mut() else {
            return false;
        };
        if writeln!(input, "prepare-update {id}").is_err() {
            return false;
        }
        let deadline = Instant::now() + Duration::from_secs(3);
        while let Ok(reply) = self
            .replies
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        {
            if reply == format!("update-ready {id}") {
                return true;
            }
            if reply == format!("update-busy {id}") {
                return false;
            }
        }
        self.resume();
        false
    }

    fn resume(&mut self) {
        if let Some(input) = self.child.stdin.as_mut() {
            let _ = writeln!(input, "resume");
        }
    }
}

fn stop(mut child: Child) {
    drop(child.stdin.take());
    let until = Instant::now() + Duration::from_secs(5);
    while Instant::now() < until {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn launch_url(line: &str) -> Option<Url> {
    let url = Url::parse(line.trim_end()).ok()?;
    let token = url.fragment()?.strip_prefix("token=")?;
    (url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port().is_some_and(|p| p > 0)
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query().is_none()
        && token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
    .then_some(url)
}

fn start(app: &tauri::App) -> Result<(Sidecar, Url), Box<dyn std::error::Error>> {
    let runtime = app.path().resource_dir()?.join("runtime");
    let bin = if cfg!(target_os = "linux") {
        runtime.join("bin")
    } else {
        env::current_exe()?
            .parent()
            .ok_or("No executable directory")?
            .to_owned()
    };
    let sidecar = |name: &str| bin.join(format!("{}{}", name, env::consts::EXE_SUFFIX));
    let gh = sidecar("gh");
    let data = app.path().app_local_data_dir()?.join("installations");
    let config = data.join(".github-cli");
    fs::create_dir_all(&config)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for dir in [&data, &config] {
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
        }
    }
    let mut cmd = Command::new(sidecar("dwi-node"));
    cmd.arg(runtime.join("src/native-launch.mjs"))
        .current_dir(&runtime)
        .env("DUST_WAVE_INSTALLER_HOME", data)
        .env("GH_CONFIG_DIR", config)
        .env("DUST_WAVE_GH", gh)
        .env("GH_BROWSER", "true")
        .env("PATH", &bin)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_NO_EXTENSION_UPDATE_NOTIFIER", "1")
        .env("GH_TELEMETRY", "false")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for name in [
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GH_ENTERPRISE_TOKEN",
        "GITHUB_ENTERPRISE_TOKEN",
        "GH_HOST",
        "NODE_OPTIONS",
        "NODE_PATH",
        "NODE_EXTRA_CA_CERTS",
    ] {
        cmd.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().ok_or("No server output")?;
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = String::new();
            if !matches!((&mut reader).take(512).read_line(&mut line), Ok(n) if n > 0 && line.ends_with('\n'))
            {
                break;
            }
            if send.send(line.trim_end().to_owned()).is_err() {
                break;
            }
        }
    });
    if let Some(url) = receive
        .recv_timeout(Duration::from_secs(15))
        .ok()
        .and_then(|line| launch_url(&line))
    {
        return Ok((
            Sidecar {
                child,
                replies: receive,
                request_id: 0,
            },
            url,
        ));
    }
    stop(child);
    Err("Could not start the installer service".into())
}

fn approval_path(url: &Url, origin: &url::Origin) -> bool {
    let nonce = url.path().strip_prefix("/connect/github/").unwrap_or("");
    url.origin() == *origin
        && nonce.len() == 43
        && nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        && url.query().is_none()
        && url.fragment().is_none()
}

fn external_link(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}

fn installer_page(url: &Url, origin: Option<&url::Origin>) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match origin {
        Some(expected) => url.origin() == *expected,
        None => {
            url.port().is_none()
                && matches!(
                    (url.scheme(), url.host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                )
        }
    }
}

fn update_action(url: &Url) -> bool {
    url.path() == "/check-installer-updates" && url.query().is_none() && url.fragment().is_none()
}

fn launch_window(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    app.set_menu(tauri::menu::Menu::default(app.handle())?)?;
    let started = start(app);
    let url = match started {
        Ok((child, url)) => {
            app.manage(Service(Mutex::new(Some(child))));
            WebviewUrl::External(url)
        }
        Err(_) => WebviewUrl::App("index.html".into()),
    };
    let origin = match &url {
        WebviewUrl::External(url) => Some(url.origin()),
        _ => None,
    };
    let popup_origin = origin.clone();
    let handle = app.handle().clone();
    WebviewWindowBuilder::new(app, "installer", url)
        .title("Dust Wave Installer")
        .incognito(true)
        .inner_size(1100.0, 800.0)
        .min_inner_size(580.0, 480.0)
        .initialization_script(include_str!("update-button.js"))
        .on_navigation(move |url| {
            if installer_page(url, origin.as_ref()) {
                if update_action(url) {
                    updates::check(&handle);
                    return false;
                }
                if origin
                    .as_ref()
                    .is_some_and(|expected| approval_path(url, expected))
                {
                    let _ = open::that_detached(url.as_str());
                    return false;
                }
                return true;
            }
            if origin.is_some() && external_link(url) {
                let _ = open::that_detached(url.as_str());
            }
            false
        })
        .on_new_window(move |url, _| {
            if external_link(&url)
                || popup_origin
                    .as_ref()
                    .is_some_and(|o| approval_path(&url, o))
            {
                let _ = open::that_detached(url.as_str());
            }
            NewWindowResponse::Deny
        })
        .build()?;
    #[cfg(all(
        dustwave_siri_preview,
        target_os = "macos",
        target_arch = "aarch64",
        debug_assertions
    ))]
    let _ = siri_setup::APP.set(app.handle().clone());
    updates::check_on_launch(app);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(updates::Controls::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(launch_window)
        .build(tauri::generate_context!())
        .expect("Unable to open Dust Wave Installer")
        .run(|app, event| {
            if updates::is_installing(app) {
                match &event {
                    tauri::RunEvent::WindowEvent {
                        event: tauri::WindowEvent::CloseRequested { api, .. },
                        ..
                    } => {
                        api.prevent_close();
                        return;
                    }
                    tauri::RunEvent::ExitRequested { api, .. } => {
                        api.prevent_exit();
                        return;
                    }
                    _ => (),
                }
            }
            if let tauri::RunEvent::WindowEvent {
                event: tauri::WindowEvent::Destroyed,
                ..
            } = event
            {
                app.exit(0);
            }
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<Service>() {
                    if let Some(child) = state.0.lock().unwrap().take() {
                        stop(child.child);
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_button_is_intercepted_only_on_installer_pages() {
        let origin = Url::parse("http://127.0.0.1:4151/").unwrap().origin();
        let accepts = |raw, expected| {
            let url = Url::parse(raw).unwrap();
            installer_page(&url, expected) && update_action(&url)
        };
        assert!(accepts(
            "http://127.0.0.1:4151/check-installer-updates",
            Some(&origin)
        ));
        assert!(accepts("tauri://localhost/check-installer-updates", None));
        assert!(accepts(
            "http://tauri.localhost/check-installer-updates",
            None
        ));
        assert!(!accepts(
            "http://127.0.0.1:4152/check-installer-updates",
            Some(&origin)
        ));
        assert!(!accepts(
            "http://127.0.0.1:4151/check-installer-updates?next=1",
            Some(&origin)
        ));
        assert!(!accepts(
            "https://example.org/check-installer-updates",
            None
        ));
    }

    #[test]
    fn only_the_launched_loopback_service_can_host_the_view() {
        let nonce = "a".repeat(43);
        let base = "http://127.0.0.1:4151";
        let url = launch_url(&format!("{base}/#token={nonce}")).unwrap();
        for text in [
            "https://example.org/",
            "http://localhost:4151/",
            "http://a@127.0.0.1:4151/",
            "http://127.0.0.1:4151/not-home",
        ] {
            assert!(launch_url(&format!("{text}#token={nonce}")).is_none());
        }
        assert!(launch_url(&format!("{base}/#token=short")).is_none());
        let approval = Url::parse(&format!("{base}/connect/github/{nonce}")).unwrap();
        assert!(approval_path(&approval, &url.origin()));
        assert!(!approval_path(&url, &url.origin()));
        assert!(!external_link(&approval));
        assert!(external_link(
            &Url::parse("https://github.com/login/device").unwrap()
        ));
        assert!(!external_link(&Url::parse("file:///system").unwrap()));
    }
}
