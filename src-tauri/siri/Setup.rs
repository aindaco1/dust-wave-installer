fn show_setup(ready: bool, updating: bool, focus: impl FnOnce() -> bool) -> bool {
    ready && !updating && focus()
}

#[cfg(test)]
#[path = "SetupTests.rs"]
mod tests;

#[cfg(all(
    dustwave_siri_preview,
    target_os = "macos",
    target_arch = "aarch64",
    debug_assertions
))]
mod native {
    use super::show_setup;
    use crate::{updates, Service};
    use std::sync::OnceLock;
    use tauri::Manager;

    pub static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

    // Run off the UI thread. Ask only for acknowledgement from the existing local page.
    #[no_mangle]
    pub extern "C" fn dw_siri_show_check(mode: i32) -> i32 {
        use std::{
            sync::mpsc,
            time::{Duration, SystemTime, UNIX_EPOCH},
        };
        let Some(app) = APP.get() else { return 0 };
        let Some(window) = app.get_webview_window("installer") else {
            return 0;
        };
        if !matches!(mode, 1 | 2)
            || !window.is_focused().unwrap_or(false)
            || updates::is_installing(app)
        {
            return 0;
        }
        let Ok(url) = window.url() else { return 0 };
        if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") || url.path() != "/" {
            return 0;
        }
        let Some(port) = url.port() else { return 0 };
        let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
            return 0;
        };
        let script = include_str!("Review.js")
            .replace("__UNTIL__", &(now.as_millis() + 1000).to_string())
            .replace("__PORT__", &port.to_string())
            .replace("__MODE__", &mode.to_string());
        let (send, receive) = mpsc::sync_channel(1);
        if window
            .eval_with_callback(script, move |result| {
                let _ = send.try_send(result == "true");
            })
            .is_err()
        {
            return 0;
        }
        i32::from(receive.recv_timeout(Duration::from_millis(1500)) == Ok(true))
    }

    // Called on the main actor. Never launch a second service or navigate a webview.
    #[no_mangle]
    pub extern "C" fn dw_siri_open_setup() -> i32 {
        let Some(app) = APP.get() else { return 0 };
        let ready = app.try_state::<Service>().is_some_and(|service| {
            service.0.try_lock().is_ok_and(|mut slot| {
                slot.as_mut()
                    .is_some_and(|sidecar| matches!(sidecar.child.try_wait(), Ok(None)))
            })
        });
        i32::from(show_setup(ready, updates::is_installing(app), || {
            app.get_webview_window("installer").is_some_and(|window| {
                window
                    .unminimize()
                    .and_then(|_| window.show())
                    .and_then(|_| window.set_focus())
                    .is_ok()
            })
        }))
    }
}

#[cfg(all(
    dustwave_siri_preview,
    target_os = "macos",
    target_arch = "aarch64",
    debug_assertions
))]
pub use native::APP;
