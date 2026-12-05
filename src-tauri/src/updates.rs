use super::Service;
use std::{
    fs,
    io::{Read, Seek, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{Menu, MenuItem, HELP_SUBMENU_ID},
    App, AppHandle, Manager, Wry,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::{Update, UpdaterExt};

const LABEL: &str = "Check for Installer Updates…";
const DOWNLOADS: &str = "https://github.com/aindaco1/dust-wave-installer-releases/releases/latest";
const DAY: u64 = 24 * 60 * 60;

#[derive(Default)]
struct Check {
    running: bool,
    manual: bool,
}

impl Check {
    fn begin(&mut self, manual: bool) -> bool {
        self.manual |= manual;
        if self.running {
            return false;
        }
        self.running = true;
        true
    }
    fn interactive_result(&mut self) -> bool {
        if !self.manual {
            self.running = false;
        }
        self.manual
    }
}

struct Controls {
    check: Mutex<Check>,
    menu: MenuItem<Wry>,
    installing: AtomicBool,
}

fn claim_launch_check(dir: &Path, now: u64) -> bool {
    let claim = || -> std::io::Result<bool> {
        fs::create_dir_all(dir)?;
        let mut stamp = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(dir.join("last-installer-update-check"))?;
        if stamp.try_lock().is_err() {
            return Ok(false);
        }
        let mut stored = String::new();
        Read::by_ref(&mut stamp)
            .take(32)
            .read_to_string(&mut stored)?;
        if stored
            .parse::<u64>()
            .ok()
            .is_some_and(|last| last <= now && now - last < DAY)
        {
            return Ok(false);
        }
        stamp.rewind()?;
        stamp.set_len(0)?;
        write!(stamp, "{now}")?;
        Ok(true)
    };
    claim().unwrap_or(false)
}

pub fn setup(app: &mut App) -> tauri::Result<()> {
    let menu = Menu::default(app.handle())?;
    let item = MenuItem::with_id(app, "installer-update-check", LABEL, true, None::<&str>)?;
    if let Some(help) = menu
        .get(HELP_SUBMENU_ID)
        .and_then(|item| item.as_submenu().cloned())
    {
        help.prepend(&item)?;
    }
    app.set_menu(menu)?;
    app.manage(Controls {
        check: Mutex::default(),
        installing: AtomicBool::new(false),
        menu: item,
    });
    app.on_menu_event(|app, event| {
        if event.id().as_ref() == "installer-update-check" {
            start(app, true);
        }
    });
    if !cfg!(debug_assertions) {
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            let Ok(dir) = handle.path().app_local_data_dir() else {
                return;
            };
            let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
                return;
            };
            if claim_launch_check(&dir, now.as_secs()) {
                start(&handle, false);
            }
        });
    }
    Ok(())
}

fn start(app: &AppHandle, manual: bool) {
    if !app.state::<Controls>().check.lock().unwrap().begin(manual) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = match handle
            .updater_builder()
            .timeout(Duration::from_secs(15))
            .build()
        {
            Ok(updater) => updater.check().await,
            Err(err) => Err(err),
        };
        let controls = handle.state::<Controls>();
        let interactive = controls.check.lock().unwrap().interactive_result();
        if !interactive {
            if let Ok(Some(release)) = result {
                let _ = controls
                    .menu
                    .set_text(format!("{LABEL} ({} available)", release.version));
                title(
                    &handle,
                    &format!("Installer {} available in Help", release.version),
                );
            }
            return;
        }
        match result {
            Ok(Some(release)) => offer(&handle, release).await,
            Ok(None) => info(&handle, &format!("Dust Wave Installer {} is up to date.",handle.package_info().version)),
            Err(_) => fallback(&handle, "Could not check for an installer update. Check your connection, try again, or open the official downloads."),
        }
        let _ = controls.menu.set_text(LABEL);
        let _ = controls.menu.set_enabled(true);
        title(&handle, "");
        *controls.check.lock().unwrap() = Check::default();
    });
}

fn title(app: &AppHandle, status: &str) {
    if let Some(window) = app.get_webview_window("installer") {
        let label = if status.is_empty() {
            "Dust Wave Installer".to_owned()
        } else {
            format!("Dust Wave Installer — {status}")
        };
        let _ = window.set_title(&label);
    }
}

fn prompt(app: &AppHandle, text: &str, accept: Option<&str>) -> bool {
    let mut dialog = app.dialog().message(text).title("Dust Wave Installer");
    if let Some(window) = app.get_webview_window("installer") {
        dialog = dialog.parent(&window);
    }
    if let Some(label) = accept {
        dialog = dialog.buttons(MessageDialogButtons::OkCancelCustom(
            label.into(),
            "Not now".into(),
        ));
    }
    dialog.blocking_show()
}

fn info(app: &AppHandle, text: &str) {
    prompt(app, text, None);
}

fn fallback(app: &AppHandle, text: &str) {
    if prompt(app, text, Some("Open downloads")) {
        let _ = open::that_detached(DOWNLOADS);
    }
}

pub fn is_installing(app: &AppHandle) -> bool {
    app.try_state::<Controls>()
        .is_some_and(|state| state.installing.load(Ordering::SeqCst))
}

async fn offer(app: &AppHandle, mut release: Update) {
    let controls = app.state::<Controls>();
    let item = &controls.menu;
    let _ = item.set_enabled(false);
    let version = &release.version;
    if !prompt(
        app,
        &format!("Version {version} is available. Download the signed installer update?"),
        Some("Download update"),
    ) {
        return;
    }
    title(app, "Downloading installer update…");
    let mut received: u64 = 0;
    let mut last = Instant::now();
    release.timeout = Some(Duration::from_secs(600));
    let bytes = match release
        .download(
            |count, total| {
                received = received.saturating_add(count as u64);
                if last.elapsed() < Duration::from_millis(300) {
                    return;
                }
                last = Instant::now();
                let amount = received / 1_048_576;
                let text = match total {
                    Some(total) => format!(
                        "Downloading update · {amount} of {} MiB",
                        total.div_ceil(1_048_576)
                    ),
                    None => format!("Downloading update · {amount} MiB"),
                };
                title(app, &text);
                let _ = item.set_text(text);
            },
            || {},
        )
        .await
    {
        Ok(bytes) => bytes,
        Err(_) => {
            fallback(app,"The installer could not download and verify this update. You can try again or open the official downloads.");
            return;
        }
    };
    title(app, "Update downloaded and verified");
    if !prompt(app,&format!("Install version {version} and restart Dust Wave Installer now? Your existing sites keep running."),Some("Install and restart")) { return; }
    // The sidecar grants this reservation only while idle and blocks new setup work until restart.
    // If startup failed, there is no sidecar or active setup to interrupt.
    let reserved = app.try_state::<Service>().is_none_or(|service| {
        service
            .0
            .lock()
            .unwrap()
            .as_mut()
            .is_some_and(|sidecar| sidecar.reserve_update())
    });
    if !reserved {
        info(app,"Finish the current setup, deployment or browser approval, then check for the installer update again.");
        return;
    }
    controls.installing.store(true, Ordering::SeqCst);
    title(app, "Installing update…");
    if release.install(bytes).is_err() {
        controls.installing.store(false, Ordering::SeqCst);
        if let Some(service) = app.try_state::<Service>() {
            if let Some(sidecar) = service.0.lock().unwrap().as_mut() {
                sidecar.resume();
            }
        }
        fallback(app,"The operating system could not install the update. Your sites are unchanged. You can open the official downloads to update manually.");
        return;
    }
    controls.installing.store(false, Ordering::SeqCst);
    app.request_restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manual_checks_join_an_ongoing_launch_check() {
        let mut check = Check::default();
        assert!(check.begin(false));
        assert!(!check.begin(true));
        assert!(check.interactive_result());
        assert!(!check.begin(true));
        let mut background = Check::default();
        assert!(background.begin(false));
        assert!(!background.interactive_result());
        assert!(background.begin(true));
    }
    #[test]
    fn launch_attempts_are_bounded_even_when_the_network_is_offline() {
        let dir =
            std::env::temp_dir().join(format!("dust-wave-updater-policy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(claim_launch_check(&dir, 100));
        assert!(!claim_launch_check(&dir, 100));
        assert!(!claim_launch_check(&dir, 100 + DAY - 1));
        assert!(claim_launch_check(&dir, 100 + DAY));
        assert!(claim_launch_check(&dir, 50));
        fs::remove_dir_all(dir).unwrap();
    }
}
