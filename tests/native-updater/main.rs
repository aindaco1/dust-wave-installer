// This entry point belongs only to the disposable previous-version CI package.
use std::{env, fs, time::Duration};
use tauri_plugin_updater::{Error, UpdaterExt};

async fn exercise(app: tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let origin = env::var("DWI_FIXTURE_ORIGIN")?;
    let version = env::var("DWI_FIXTURE_VERSION")?;
    let at = |name: &str| -> tauri_plugin_updater::Result<_> {
        app.updater_builder()
            .endpoints(vec![format!("{origin}/{name}").parse().unwrap()])?
            .timeout(Duration::from_secs(90))
            .restart_after_install(false)
            .build()
    };
    if !matches!(
        at("wrong-platform")?.check().await,
        Err(Error::TargetsNotFound(_))
    ) {
        return Err(
            "The installed package accepted a feed for another bundle or architecture".into(),
        );
    }
    let mismatched = at("wrong-version")?
        .check()
        .await?
        .ok_or("Missing negative fixture")?;
    if !matches!(
        mismatched.download(|_, _| {}, || {}).await,
        Err(Error::SignedVersionMismatch { .. })
    ) {
        return Err("A valid signature for another version was not refused".into());
    }
    let update = at("candidate")?
        .check()
        .await?
        .ok_or("The release was not offered")?;
    if update.current_version != "0.0.1"
        || update.version != version
        || update.download_url.path() != "/artifact"
    {
        return Err("The updater chose the wrong release, bundle, or source version".into());
    }
    let mut bytes = update.download(|_, _| {}, || {}).await?;
    if bytes.is_empty() {
        return Err("Empty release artifact".into());
    }
    bytes[0] ^= 1;
    if !matches!(update.verify(&bytes), Err(Error::Minisign(_))) {
        return Err("Modified bytes were not rejected".into());
    }
    bytes[0] ^= 1;
    // On Windows the real installer starts and exits this process.
    fs::write(
        env::var_os("DWI_FIXTURE_EVIDENCE").ok_or("Missing evidence path")?,
        format!("{} -> {}", update.current_version, update.version),
    )?;
    update.install(bytes)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(error) = tauri::async_runtime::block_on(exercise(handle.clone())) {
                    eprintln!("Update acceptance failed: {error}");
                    std::process::exit(1);
                }
                handle.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("start installed updater fixture");
}
