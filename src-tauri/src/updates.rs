use reqwest::{Client, StatusCode, Url};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
#[cfg(target_os = "windows")]
use std::process::Command;
use tauri::Emitter;
use std::time::Duration;

const REPOSITORY_PATH: &str = "/que2333/Highlight-Assistant/releases/";
const LATEST_URL: &str = "https://api.github.com/repos/que2333/Highlight-Assistant/releases/latest";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    current_version: String,
    release: Option<ReleaseInfo>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseInfo {
    version: String,
    name: String,
    notes: String,
    published_at: Option<String>,
    page_url: String,
    status: ReleaseStatus,
    download: Option<DownloadInfo>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum ReleaseStatus { UpdateAvailable, UpToDate, Ahead }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadInfo { name: String, url: String, size: u64, sha256: Option<String> }

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    draft: bool,
    prerelease: bool,
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset { name: String, browser_download_url: String, state: String, size: u64, digest: Option<String> }

fn release_url(value: &str, kind: &str) -> bool {
    Url::parse(value).is_ok_and(|url| url.scheme() == "https" && url.host_str() == Some("github.com")
        && url.username().is_empty() && url.password().is_none() && url.port().is_none()
        && url.path().starts_with(&format!("{REPOSITORY_PATH}{kind}/")))
}

fn release_info(release: GitHubRelease, current: &Version, platform: &str, arch: &str) -> Result<ReleaseInfo, String> {
    let version = Version::parse(release.tag_name.strip_prefix('v').unwrap_or(&release.tag_name))
        .map_err(|_| "发布版本号暂时无法识别，请前往发布页面查看。".to_string())?;
    if release.draft || release.prerelease || !version.pre.is_empty() || !release_url(&release.html_url, "tag") {
        return Err("暂时无法确认正式发布版本，请前往发布页面查看。".into());
    }
    let installers = if platform == "windows" && arch == "x86_64" {
        vec![format!("Highlight-Assistant_{version}_x64-setup.exe"), format!("划词助手_{version}_x64-setup.exe")]
    } else { vec![] };
    let download = release.assets.into_iter().find(|asset| installers.contains(&asset.name)
        && asset.state == "uploaded" && asset.size > 0 && release_url(&asset.browser_download_url, "download"))
        .map(|asset| DownloadInfo { name: asset.name, url: asset.browser_download_url, size: asset.size,
            sha256: asset.digest.and_then(|digest| digest.strip_prefix("sha256:").map(str::to_ascii_lowercase)) });
    let status = match version.cmp_precedence(current) {
        std::cmp::Ordering::Greater => ReleaseStatus::UpdateAvailable,
        std::cmp::Ordering::Equal => ReleaseStatus::UpToDate,
        std::cmp::Ordering::Less => ReleaseStatus::Ahead,
    };
    Ok(ReleaseInfo {
        name: release.name.filter(|name| !name.trim().is_empty()).unwrap_or_else(|| format!("划词助手 v{version}")),
        version: version.to_string(), notes: release.body.unwrap_or_default(), published_at: release.published_at,
        page_url: release.html_url, status, download,
    })
}

#[tauri::command]
#[cfg(target_os = "windows")]
pub async fn install_update(app: tauri::AppHandle, window: tauri::WebviewWindow, url: String, sha256: String, size: u64) -> Result<(), String> {
    if window.label() != "settings" { return Err("请从版本更新窗口安装".into()); }
    if !release_url(&url, "download") || sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) || !(1024..=200 * 1024 * 1024).contains(&size) {
        return Err("安装包信息无效，请重新检查更新".into());
    }
    let client = Client::builder().user_agent(format!("Highlight-Assistant/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(300)).build().map_err(connection_error)?;
    let mut response = client.get(&url).send().await.map_err(connection_error)?;
    if !response.status().is_success() { return Err("下载更新失败，请稍后重试".into()); }
    if response.content_length().is_some_and(|length| length != size) { return Err("安装包大小与发布信息不符，已取消更新".into()); }
    let mut bytes = Vec::with_capacity(size as usize);
    let mut hasher = Sha256::new();
    while let Some(chunk) = response.chunk().await.map_err(connection_error)? {
        bytes.extend_from_slice(&chunk);
        hasher.update(&chunk);
        if bytes.len() as u64 > size { return Err("下载文件超过预期大小，已取消更新".into()); }
        let _ = app.emit_to("settings", "update:download-progress", serde_json::json!({ "downloaded": bytes.len(), "total": size }));
    }
    if bytes.len() as u64 != size || format!("{:x}", hasher.finalize()) != sha256.to_ascii_lowercase() {
        return Err("安装包校验失败，已取消更新".into());
    }
    let current = Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| "无法读取当前版本".to_string())?;
    let installer = std::env::temp_dir().join(format!("Highlight-Assistant-Update-{current}.exe"));
    fs::write(&installer, bytes).map_err(|error| format!("无法保存更新文件：{error}"))?;
    Command::new(&installer).args(["/P", "/R"]).spawn().map_err(|error| {
        let _ = fs::remove_file(&installer);
        format!("无法启动安装程序：{error}")
    })?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
#[cfg(not(target_os = "windows"))]
pub async fn install_update(_app: tauri::AppHandle, _window: tauri::WebviewWindow, _url: String, _sha256: String, _size: u64) -> Result<(), String> {
    Err("此平台暂不支持应用内安装，请前往发布页面下载更新".into())
}

fn connection_error(error: reqwest::Error) -> String {
    eprintln!("[updates] {error}");
    if error.is_timeout() { "检查更新超时，请稍后重试，或前往发布页面下载。".into() }
    else { "暂时无法连接 GitHub，请检查网络后重试，或前往发布页面下载。".into() }
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let current = Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| "无法读取当前版本，请重新打开应用。".to_string())?;
    let client = Client::builder().user_agent(format!("Highlight-Assistant/{current}"))
        .connect_timeout(Duration::from_secs(6)).timeout(Duration::from_secs(15))
        .build().map_err(connection_error)?;
    let mut response = client.get(LATEST_URL).header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2026-03-10").send().await.map_err(connection_error)?;
    if response.status() == StatusCode::NOT_FOUND { return Ok(UpdateInfo { current_version: current.to_string(), release: None }); }
    if response.status() == StatusCode::FORBIDDEN || response.status() == StatusCode::TOO_MANY_REQUESTS {
        return Err("检查更新暂时受限，请稍后重试，或前往发布页面查看。".into());
    }
    if !response.status().is_success() { return Err("发布服务暂时不可用，请稍后重试。".into()); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(connection_error)? {
        if bytes.len() + chunk.len() > 1024 * 1024 { return Err("更新信息过大，请前往发布页面查看。".into()); }
        bytes.extend_from_slice(&chunk);
    }
    let release: GitHubRelease = serde_json::from_slice(&bytes).map_err(|_| "更新信息暂时无法读取，请稍后重试。".to_string())?;
    let release = release_info(release, &current, std::env::consts::OS, std::env::consts::ARCH)?;
    Ok(UpdateInfo { current_version: current.to_string(), release: Some(release) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(version: &str) -> GitHubRelease {
        serde_json::from_value(serde_json::json!({
            "tag_name": format!("v{version}"), "name": null, "body": "修复与改进", "html_url": format!("https://github.com/que2333/Highlight-Assistant/releases/tag/v{version}"),
            "published_at": "2026-12-02T08:00:00Z", "draft": false, "prerelease": false,
            "assets": [{"name": format!("划词助手_{version}_x64-setup.exe"), "browser_download_url": format!("https://github.com/que2333/Highlight-Assistant/releases/download/v{version}/setup.exe"), "state": "uploaded", "size": 1000, "digest": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]
        })).unwrap()
    }

    #[test]
    fn compares_numeric_versions_and_prereleases() {
        for (latest, installed, expected) in [("0.4.10", "0.4.9", ReleaseStatus::UpdateAvailable), ("0.4.2", "0.4.2", ReleaseStatus::UpToDate), ("0.4.1", "0.4.2", ReleaseStatus::Ahead), ("0.4.2", "0.4.2-beta.1", ReleaseStatus::UpdateAvailable), ("0.4.2", "0.4.2+local", ReleaseStatus::UpToDate)] {
            assert_eq!(release_info(sample(latest), &Version::parse(installed).unwrap(), "windows", "x86_64").unwrap().status, expected);
        }
    }

    #[test]
    fn matches_only_the_current_platform_installer() {
        let current = Version::parse("0.4.1").unwrap();
        assert!(release_info(sample("0.4.2"), &current, "windows", "x86_64").unwrap().download.is_some());
        assert!(release_info(sample("0.4.2"), &current, "macos", "aarch64").unwrap().download.is_none());
        assert!(release_info(sample("0.4.2"), &current, "windows", "aarch64").unwrap().download.is_none());
        let mut published = sample("0.4.3");
        published.assets[0].name = "Highlight-Assistant_0.4.3_x64-setup.exe".into();
        assert!(release_info(published, &current, "windows", "x86_64").unwrap().download.is_some());
    }

    #[test]
    fn ignores_unready_and_foreign_downloads() {
        let current = Version::parse("0.4.1").unwrap();
        let mut release = sample("0.4.2");
        release.assets[0].browser_download_url = "https://example.com/setup.exe".into();
        assert!(release_info(release, &current, "windows", "x86_64").unwrap().download.is_none());
        let mut release = sample("0.4.2");
        release.assets[0].state = "starter".into();
        assert!(release_info(release, &current, "windows", "x86_64").unwrap().download.is_none());
    }

    #[test]
    fn rejects_drafts_prereleases_and_invalid_metadata() {
        let current = Version::parse("0.4.1").unwrap();
        let mut draft = sample("0.4.2"); draft.draft = true;
        assert!(release_info(draft, &current, "windows", "x86_64").is_err());
        let mut preview = sample("0.4.2"); preview.prerelease = true;
        assert!(release_info(preview, &current, "windows", "x86_64").is_err());
        assert!(release_info(sample("0.4.2-beta.1"), &current, "windows", "x86_64").is_err());
        assert!(release_info(sample("not-a-version"), &current, "windows", "x86_64").is_err());
    }

    #[test]
    fn restricts_urls_to_this_repository() {
        assert!(!release_url("http://github.com/que2333/Highlight-Assistant/releases/tag/v1", "tag"));
        assert!(!release_url("https://github.com.evil.test/que2333/Highlight-Assistant/releases/tag/v1", "tag"));
        assert!(!release_url("https://github.com/other/project/releases/tag/v1", "tag"));
        assert!(!release_url("https://user@github.com/que2333/Highlight-Assistant/releases/tag/v1", "tag"));
    }
}
