use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

pub const DEFAULT_BASE_URL: &str = "https://opencode.ai/inference/go/openai/v1";
pub const DEFAULT_MODEL: &str = "deepseek-v4.1-flash";
pub const DEFAULT_PROVIDER_ID: &str = "opencode-go";
pub const DEFAULT_QUICK_ASK_SHORTCUT: &str = "Alt+P";
pub const DEFAULT_SCREENSHOT_SHORTCUT: &str = "Alt+Z";

const LEGACY_BLACKLIST_PRESETS: &[&str] = &[
    "explorer.exe", "snipaste.exe", "pixpin.exe", "sharex.exe", "snippingtool.exe",
    "excel.exe", "powerpnt.exe", "photoshop.exe", "illustrator.exe", "blender.exe", "mstsc.exe",
    "com.apple.finder", "com.adobe.photoshop", "com.adobe.illustrator", "com.figma.desktop",
    "org.blenderfoundation.blender",
];

fn default_translate_effort() -> String {
    "none".to_string()
}

fn default_explain_effort() -> String {
    "none".to_string()
}

fn default_quick_ask_effort() -> String {
    "minimal".to_string()
}

fn default_selection_filter_mode() -> String {
    "blacklist".to_string()
}

fn default_selection_actions() -> Vec<String> {
    ["explain", "translate", "ask", "copy"].iter().map(|id| id.to_string()).collect()
}

fn default_action_order() -> Vec<String> {
    ["explain", "translate", "ask", "copy", "search", "summarize", "quote", "polish"].iter().map(|id| id.to_string()).collect()
}

fn default_screenshot_tool_shortcuts() -> std::collections::HashMap<String, String> {
    [("explain".to_string(), "Space".to_string())].into_iter().collect()
}

fn default_true() -> bool { true }
fn default_trigger_mode() -> String { "selected".to_string() }
fn default_selection_shortcut() -> String { "Ctrl+Shift+Space".to_string() }
fn default_opacity() -> u8 { 100 }
fn default_search_url() -> String { "https://www.bing.com/search?q={{text}}".to_string() }
fn default_screenshot_shortcut() -> String { DEFAULT_SCREENSHOT_SHORTCUT.to_string() }
fn default_scroll_screenshot_shortcut() -> String { "Alt+C".to_string() }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomAction {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub prompt: String,
    #[serde(default)]
    pub provider_id: String,
}

fn default_provider_id() -> String {
    DEFAULT_PROVIDER_ID.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    #[serde(default)]
    pub is_builtin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub api_key: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub providers: Vec<ProviderConfig>,
    #[serde(default = "default_provider_id")]
    pub active_provider_id: String,
    pub quick_ask_shortcut: String,
    #[serde(default = "default_true")]
    pub quick_ask_enabled: bool,
    #[serde(default = "default_true")]
    pub quick_ask_tray_click: bool,
    #[serde(default)]
    pub quick_ask_read_clipboard: bool,
    #[serde(default)]
    pub quick_ask_provider_id: String,
    #[serde(default)]
    pub quick_ask_target_lang: Option<String>,
    pub selection_enabled: bool,
    pub auto_popup_on_select: bool,
    pub translate_target_lang: String,
    pub blacklist: Vec<String>,
    #[serde(default)]
    pub blacklist_presets_removed: bool,
    #[serde(default)]
    pub whitelist: Vec<String>,
    #[serde(default = "default_selection_filter_mode")]
    pub selection_filter_mode: String,
    #[serde(default)]
    pub toolbar_compact: bool,
    #[serde(default = "default_selection_actions")]
    pub selection_actions: Vec<String>,
    pub launch_at_login: bool,
    pub show_reasoning: bool,
    #[serde(default = "default_translate_effort")]
    pub translate_reasoning_effort: String,
    #[serde(default = "default_explain_effort")]
    pub explain_reasoning_effort: String,
    #[serde(default = "default_quick_ask_effort")]
    pub quick_ask_reasoning_effort: String,
    #[serde(default = "default_trigger_mode")]
    pub selection_trigger_mode: String,
    #[serde(default = "default_selection_shortcut")]
    pub selection_shortcut: String,
    #[serde(default = "default_true")]
    pub follow_toolbar: bool,
    #[serde(default)]
    pub remember_window_size: bool,
    #[serde(default)]
    pub action_window_size: Option<(f64, f64)>,
    #[serde(default = "default_true")]
    pub auto_close: bool,
    #[serde(default = "default_true")]
    pub auto_pin: bool,
    #[serde(default)]
    pub quick_ask_pinned: Option<bool>,
    #[serde(default = "default_opacity")]
    pub window_opacity: u8,
    #[serde(default = "default_action_order")]
    pub selection_action_order: Vec<String>,
    #[serde(default)]
    pub custom_actions: Vec<CustomAction>,
    #[serde(default)]
    pub translate_provider_id: String,
    #[serde(default = "default_search_url")]
    pub search_url: String,
    #[serde(default = "default_screenshot_shortcut")]
    pub screenshot_shortcut: String,
    #[serde(default = "default_scroll_screenshot_shortcut")]
    pub scroll_screenshot_shortcut: String,
    #[serde(default = "default_true")]
    pub screenshot_hide_windows: bool,
    #[serde(default)]
    pub screenshot_save_dir: String,
    #[serde(default = "default_true")]
    pub screenshot_auto_save: bool,
    #[serde(default)]
    pub screenshot_retention_days: u32,
    #[serde(default)]
    pub screenshot_provider_id: String,
    #[serde(default)]
    pub screenshot_manual_save_dir: String,
    #[serde(default = "default_true")]
    pub screenshot_save_choose_path: bool,
    #[serde(default = "default_screenshot_tool_shortcuts")]
    pub screenshot_tool_shortcuts: std::collections::HashMap<String, String>,
    #[serde(default = "default_color_format")]
    pub screenshot_color_format: String,
    #[serde(default = "default_true")]
    pub screenshot_qr_auto_open: bool,
}

fn default_color_format() -> String { "hex".to_string() }

impl AppSettings {
    pub fn quick_ask_is_pinned(&self) -> bool {
        self.quick_ask_pinned.unwrap_or(self.auto_pin)
    }

    /// Ensures `providers` is populated and top-level `base_url` / `api_key` / `model`
    /// always mirror the currently active provider.
    pub fn normalize_providers(&mut self) {
        if !self.blacklist_presets_removed {
            self.blacklist.retain(|app| !LEGACY_BLACKLIST_PRESETS.iter().any(|preset| app.trim().eq_ignore_ascii_case(preset)));
            self.blacklist_presets_removed = true;
        }
        if self.providers.is_empty() {
            let api_key = if self.api_key.trim().is_empty() {
                read_opencode_go_api_key().unwrap_or_default()
            } else {
                self.api_key.clone()
            };
            let base_url = if self.base_url.trim().is_empty() {
                DEFAULT_BASE_URL.to_string()
            } else {
                self.base_url.clone()
            };
            let model = if self.model.trim().is_empty() {
                DEFAULT_MODEL.to_string()
            } else {
                self.model.clone()
            };
            let is_opencode = base_url.to_lowercase().contains("opencode.ai");
            self.providers.push(ProviderConfig {
                id: DEFAULT_PROVIDER_ID.to_string(),
                name: if is_opencode {
                    "OpenCode Go".to_string()
                } else {
                    "默认供应商".to_string()
                },
                base_url,
                api_key,
                model,
                is_builtin: is_opencode,
            });
            self.active_provider_id = DEFAULT_PROVIDER_ID.to_string();
        }

        if !self.providers.iter().any(|p| p.id == self.active_provider_id) {
            self.active_provider_id = self.providers[0].id.clone();
        }

        if let Some(active) = self.providers.iter().find(|p| p.id == self.active_provider_id) {
            self.base_url = active.base_url.trim().to_string();
            self.api_key = active.api_key.trim().to_string();
            self.model = active.model.trim().to_string();
        }
        if !["selected", "ctrlkey", "shortcut"].contains(&self.selection_trigger_mode.as_str()) {
            self.selection_trigger_mode = default_trigger_mode();
        }
        self.window_opacity = self.window_opacity.clamp(20, 100);
        let builtin = default_action_order();
        let mut custom_ids = std::collections::HashSet::new();
        self.custom_actions.retain(|action| !action.id.is_empty() && !builtin.contains(&action.id) && !action.name.trim().is_empty() && !action.prompt.trim().is_empty() && custom_ids.insert(action.id.clone()));
        let mut ids = builtin;
        ids.extend(self.custom_actions.iter().map(|action| action.id.clone()));
        let mut enabled = std::collections::HashSet::new();
        self.selection_actions.retain(|id| ids.contains(id) && enabled.insert(id.clone()));
        self.selection_actions.truncate(8);
        if self.selection_actions.is_empty() { self.selection_actions.push("explain".to_string()); }
        let mut ordered = std::collections::HashSet::new();
        self.selection_action_order.retain(|id| ids.contains(id) && ordered.insert(id.clone()));
        for id in ids { if ordered.insert(id.clone()) { self.selection_action_order.push(id); } }
        if !self.providers.iter().any(|provider| provider.id == self.translate_provider_id) { self.translate_provider_id.clear(); }
        if !self.providers.iter().any(|provider| provider.id == self.quick_ask_provider_id) { self.quick_ask_provider_id.clear(); }
        if let Some((width, height)) = self.action_window_size {
            if !width.is_finite() || !height.is_finite() { self.action_window_size = None; }
        }
        self.screenshot_shortcut = self.screenshot_shortcut.trim().to_string();
        self.scroll_screenshot_shortcut = self.scroll_screenshot_shortcut.trim().to_string();
        self.screenshot_save_dir = self.screenshot_save_dir.trim().to_string();
        self.screenshot_manual_save_dir = self.screenshot_manual_save_dir.trim().to_string();
        if !["hex", "rgb"].contains(&self.screenshot_color_format.as_str()) { self.screenshot_color_format = default_color_format(); }
        if ![0, 7, 15, 30].contains(&self.screenshot_retention_days) { self.screenshot_retention_days = 0; }
        if !self.providers.iter().any(|provider| provider.id == self.screenshot_provider_id) { self.screenshot_provider_id.clear(); }
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        let key = read_opencode_go_api_key().unwrap_or_default();
        let default_provider = ProviderConfig {
            id: DEFAULT_PROVIDER_ID.to_string(),
            name: "OpenCode Go".to_string(),
            base_url: DEFAULT_BASE_URL.to_string(),
            api_key: key.clone(),
            model: DEFAULT_MODEL.to_string(),
            is_builtin: true,
        };
        Self {
            api_key: key,
            base_url: DEFAULT_BASE_URL.to_string(),
            model: DEFAULT_MODEL.to_string(),
            providers: vec![default_provider],
            active_provider_id: DEFAULT_PROVIDER_ID.to_string(),
            quick_ask_shortcut: DEFAULT_QUICK_ASK_SHORTCUT.to_string(),
            quick_ask_enabled: true,
            quick_ask_tray_click: true,
            quick_ask_read_clipboard: false,
            quick_ask_provider_id: String::new(),
            quick_ask_target_lang: None,
            selection_enabled: true,
            auto_popup_on_select: true,
            translate_target_lang: "zh-CN".to_string(),
            blacklist: Vec::new(),
            blacklist_presets_removed: true,
            whitelist: Vec::new(),
            selection_filter_mode: default_selection_filter_mode(),
            toolbar_compact: true,
            selection_actions: default_selection_actions(),
            launch_at_login: true,
            show_reasoning: true,
            translate_reasoning_effort: default_translate_effort(),
            explain_reasoning_effort: default_explain_effort(),
            quick_ask_reasoning_effort: default_quick_ask_effort(),
            selection_trigger_mode: default_trigger_mode(),
            selection_shortcut: default_selection_shortcut(),
            follow_toolbar: true,
            remember_window_size: true,
            action_window_size: Some((658.8571428571429, 505.14285714285717)),
            auto_close: true,
            auto_pin: true,
            quick_ask_pinned: Some(false),
            window_opacity: default_opacity(),
            selection_action_order: default_action_order(),
            custom_actions: Vec::new(),
            translate_provider_id: String::new(),
            search_url: default_search_url(),
            screenshot_shortcut: default_screenshot_shortcut(),
            scroll_screenshot_shortcut: default_scroll_screenshot_shortcut(),
            screenshot_hide_windows: false,
            screenshot_save_dir: String::new(),
            screenshot_auto_save: true,
            screenshot_retention_days: 7,
            screenshot_provider_id: String::new(),
            screenshot_manual_save_dir: String::new(),
            screenshot_save_choose_path: true,
            screenshot_tool_shortcuts: default_screenshot_tool_shortcuts(),
            screenshot_color_format: default_color_format(),
            screenshot_qr_auto_open: true,
        }
    }
}

pub fn settings_path() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("HIGHLIGHT_ASSISTANT_DEV_CONFIG_DIR") { return PathBuf::from(dir).join("settings.json"); }
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("LiteAsk").join("settings.json")
}

pub fn load_settings() -> AppSettings {
    let path = settings_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            let migrate_blacklist = !parsed.blacklist_presets_removed;
            parsed.normalize_providers();
            if migrate_blacklist { let _ = save_settings(&parsed); }
            return parsed;
        }
    }
    let mut defaults = AppSettings::default();
    defaults.normalize_providers();
    let _ = save_settings(&defaults);
    defaults
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建配置目录: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| format!("序列化配置失败: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("写入配置文件失败: {e}"))
}

/// Reads the OpenCode Go API key from OpenCode's local auth.json if present.
/// Supports macOS/Linux (`~/.local/share/opencode/auth.json`) and Windows
/// (`%USERPROFILE%\.local\share\opencode\auth.json` or `%LOCALAPPDATA%\opencode\auth.json`).
pub fn read_opencode_go_api_key() -> Option<String> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local").join("share").join("opencode").join("auth.json"));
    }
    if let Some(data_local) = dirs::data_local_dir() {
        candidates.push(data_local.join("opencode").join("auth.json"));
    }

    for path in candidates {
        if let Ok(content) = fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                for provider in ["opencode-go", "opencode"] {
                    if let Some(key) = val
                        .get(provider)
                        .and_then(|v| v.get("key"))
                        .and_then(|k| k.as_str())
                    {
                        let trimmed = key.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_settings() -> AppSettings {
        serde_json::from_value(serde_json::json!({
            "apiKey": "", "baseUrl": "https://example.com/v1", "model": "test-model",
            "quickAskShortcut": "Alt+Space", "selectionEnabled": true, "autoPopupOnSelect": true,
            "translateTargetLang": "zh-CN", "blacklist": [], "launchAtLogin": false, "showReasoning": false
        })).unwrap()
    }

    #[test]
    fn old_settings_keep_provider_and_receive_window_defaults() {
        let mut settings = legacy_settings();
        settings.normalize_providers();
        assert_eq!(settings.base_url, "https://example.com/v1");
        assert_eq!(settings.model, "test-model");
        assert_eq!(settings.selection_trigger_mode, "selected");
        assert!(settings.auto_close && settings.auto_pin && settings.follow_toolbar);
        assert!(!settings.remember_window_size);
        assert_eq!(settings.window_opacity, 100);
        assert_eq!(settings.screenshot_shortcut, "Alt+Z");
        assert_eq!(settings.scroll_screenshot_shortcut, "Alt+C");
        assert!(settings.screenshot_hide_windows);
        assert!(settings.screenshot_save_dir.is_empty());
        assert!(settings.screenshot_auto_save);
        assert_eq!(settings.screenshot_retention_days, 0);
        assert!(settings.screenshot_provider_id.is_empty());
        assert!(settings.screenshot_manual_save_dir.is_empty());
        assert!(settings.screenshot_save_choose_path && settings.screenshot_qr_auto_open);
        assert_eq!(settings.screenshot_tool_shortcuts.get("explain").map(String::as_str), Some("Space"));
        assert_eq!(settings.screenshot_color_format, "hex");
        let restored: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert_eq!(restored.selection_actions, settings.selection_actions);
    }

    #[test]
    fn screenshot_settings_round_trip_and_trim() {
        let mut settings = legacy_settings();
        settings.screenshot_shortcut = " Ctrl+Alt+A ".into();
        settings.scroll_screenshot_shortcut = " Ctrl+Alt+C ".into();
        settings.screenshot_hide_windows = false;
        settings.screenshot_save_dir = "  D:\\截图  ".into();
        settings.screenshot_auto_save = false;
        settings.screenshot_retention_days = 15;
        settings.screenshot_manual_save_dir = "  E:\\导出  ".into();
        settings.screenshot_save_choose_path = false;
        settings.screenshot_qr_auto_open = false;
        settings.screenshot_color_format = "rgb".into();
        settings.screenshot_tool_shortcuts.insert("rect".into(), "KeyB".into());
        settings.normalize_providers();
        let restored: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert_eq!(restored.screenshot_shortcut, "Ctrl+Alt+A");
        assert_eq!(restored.scroll_screenshot_shortcut, "Ctrl+Alt+C");
        assert!(!restored.screenshot_hide_windows);
        assert_eq!(restored.screenshot_save_dir, "D:\\截图");
        assert!(!restored.screenshot_auto_save);
        assert_eq!(restored.screenshot_retention_days, 15);
        assert_eq!(restored.screenshot_manual_save_dir, "E:\\导出");
        assert!(!restored.screenshot_save_choose_path && !restored.screenshot_qr_auto_open);
        assert_eq!(restored.screenshot_color_format, "rgb");
        assert_eq!(restored.screenshot_tool_shortcuts.get("rect").map(String::as_str), Some("KeyB"));
        assert_eq!(AppSettings::default().screenshot_shortcut, DEFAULT_SCREENSHOT_SHORTCUT);
    }

    #[test]
    fn quick_ask_remembers_an_explicit_pin_choice_after_reload() {
        for pinned in [false, true] {
            let mut settings = legacy_settings();
            settings.auto_pin = !pinned;
            settings.quick_ask_pinned = Some(pinned);
            let restored: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
            assert_eq!(restored.quick_ask_pinned, Some(pinned));
            assert_eq!(restored.quick_ask_is_pinned(), pinned);
        }
    }

    #[test]
    fn legacy_quick_ask_uses_auto_pin_until_a_manual_choice_is_saved() {
        let mut settings = legacy_settings();
        assert!(settings.quick_ask_is_pinned());
        settings.auto_pin = false;
        assert!(!settings.quick_ask_is_pinned());
        assert_eq!(settings.quick_ask_pinned, None);
    }

    #[test]
    fn blacklist_migration_removes_presets_once_and_preserves_custom_entries() {
        let mut settings = legacy_settings();
        settings.api_key = "test-key".into();
        settings.blacklist = LEGACY_BLACKLIST_PRESETS.iter().map(|app| app.to_uppercase()).collect();
        settings.blacklist.push("custom-app.exe".into());
        settings.normalize_providers();
        assert_eq!(settings.blacklist, vec!["custom-app.exe"]);
        assert!(settings.blacklist_presets_removed);
        settings.blacklist.push("explorer.exe".into());
        let mut restored: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        restored.normalize_providers();
        assert_eq!(restored.blacklist, vec!["custom-app.exe", "explorer.exe"]);
    }

    #[test]
    fn new_settings_have_an_empty_blacklist() {
        assert!(AppSettings::default().blacklist.is_empty());
    }

    #[test]
    fn fresh_install_defaults_match_user_preferences_without_machine_paths_or_custom_provider_selections() {
        let settings = AppSettings::default();
        assert_eq!(settings.quick_ask_shortcut, "Alt+P");
        assert!(settings.toolbar_compact && settings.launch_at_login && settings.show_reasoning);
        assert_eq!(settings.selection_actions, vec!["explain", "translate", "ask", "copy"]);
        assert_eq!(settings.selection_action_order, vec!["explain", "translate", "ask", "copy", "search", "summarize", "quote", "polish"]);
        assert_eq!(settings.explain_reasoning_effort, "none");
        assert_eq!(settings.quick_ask_reasoning_effort, "minimal");
        assert!(settings.remember_window_size);
        assert_eq!(settings.quick_ask_pinned, Some(false));
        assert!(!settings.screenshot_hide_windows);
        assert_eq!(settings.screenshot_retention_days, 7);
        assert_eq!(settings.screenshot_tool_shortcuts.get("explain").map(String::as_str), Some("Space"));
        assert!(settings.screenshot_save_dir.is_empty() && settings.screenshot_manual_save_dir.is_empty());
        assert!(settings.screenshot_provider_id.is_empty() && settings.translate_provider_id.is_empty());
    }

    #[test]
    fn normalization_removes_deleted_actions_and_preserves_a_usable_toolbar() {
        let mut settings = legacy_settings();
        settings.selection_actions = vec!["deleted".into(), "copy".into(), "copy".into()];
        settings.selection_action_order = vec!["deleted".into(), "copy".into(), "copy".into()];
        settings.window_opacity = 0;
        settings.translate_provider_id = "deleted-provider".into();
        settings.normalize_providers();
        assert_eq!(settings.selection_actions, vec!["copy"]);
        assert_eq!(settings.selection_action_order[0], "copy");
        assert_eq!(settings.selection_action_order.len(), 8);
        assert_eq!(settings.window_opacity, 20);
        assert!(settings.translate_provider_id.is_empty());
        settings.selection_actions.clear();
        settings.normalize_providers();
        assert_eq!(settings.selection_actions, vec!["explain"]);
    }
}
