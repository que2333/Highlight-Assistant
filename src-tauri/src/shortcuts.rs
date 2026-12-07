use crate::config::AppSettings;
use tauri_plugin_global_shortcut::Shortcut;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind { QuickAsk, Selection, Screenshot, Scroll }

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Self::QuickAsk => "快捷助手", Self::Selection => "取词",
            Self::Screenshot => "截图", Self::Scroll => "长截图",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Binding { pub kind: Kind, pub key: String }

pub fn bindings(settings: &AppSettings, windows: bool) -> Vec<Binding> {
    let mut values = Vec::new();
    if settings.quick_ask_enabled {
        values.push((Kind::QuickAsk, &settings.quick_ask_shortcut));
    }
    if settings.selection_enabled && settings.selection_trigger_mode == "shortcut" {
        values.push((Kind::Selection, &settings.selection_shortcut));
    }
    if windows {
        values.extend([(Kind::Screenshot, &settings.screenshot_shortcut), (Kind::Scroll, &settings.scroll_screenshot_shortcut)]);
    }
    values.into_iter().filter(|(_, key)| !key.trim().is_empty())
        .map(|(kind, key)| Binding { kind, key: key.trim().to_string() }).collect()
}

pub fn changes(old: &[Binding], new: &[Binding]) -> (Vec<Binding>, Vec<Binding>) {
    (old.iter().filter(|binding| !new.contains(binding)).cloned().collect(),
     new.iter().filter(|binding| !old.contains(binding)).cloned().collect())
}

pub fn validate(values: &[Binding]) -> Result<(), String> {
    let mut parsed = Vec::new();
    for binding in values {
        let shortcut = binding.key.parse::<Shortcut>().map_err(|_| format!(
            "{}快捷键「{}」无法识别。请重新按下包含 Ctrl、Alt、Shift 或 Win 的组合键。", binding.kind.label(), binding.key))?;
        if let Some((_, label)) = parsed.iter().find(|(key, _)| *key == shortcut) {
            return Err(format!("{}快捷键与{}快捷键相同，请换一个组合键。", binding.kind.label(), label));
        }
        parsed.push((shortcut, binding.kind.label()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unrelated_settings_do_not_touch_shortcuts() {
        let old = AppSettings::default();
        let mut new = old.clone();
        new.toolbar_compact = !old.toolbar_compact;
        new.screenshot_retention_days = 7;
        assert_eq!(changes(&bindings(&old, true), &bindings(&new, true)), (vec![], vec![]));
    }

    #[test]
    fn changing_one_binding_preserves_other_bindings() {
        let old = AppSettings::default();
        let mut new = old.clone();
        new.screenshot_shortcut = "Ctrl+Shift+F8".into();
        let (removed, added) = changes(&bindings(&old, true), &bindings(&new, true));
        assert_eq!(removed.len(), 1);
        assert_eq!(added.len(), 1);
        assert_eq!(added[0].kind, Kind::Screenshot);
    }

    #[test]
    fn selection_activation_adds_and_removes_its_binding() {
        let mut old = AppSettings::default();
        old.selection_trigger_mode = "shortcut".into();
        old.selection_enabled = false;
        let mut new = old.clone();
        new.selection_enabled = true;
        let (removed, added) = changes(&bindings(&old, true), &bindings(&new, true));
        assert!(removed.is_empty());
        assert_eq!(added[0].kind, Kind::Selection);
        assert_eq!(changes(&bindings(&new, true), &bindings(&old, true)).0[0].kind, Kind::Selection);
    }

    #[test]
    fn turning_off_quick_assistant_releases_its_shortcut() {
        let old = AppSettings::default();
        let mut new = old.clone();
        new.quick_ask_enabled = false;
        let (removed, added) = changes(&bindings(&old, true), &bindings(&new, true));
        assert_eq!(removed, vec![Binding { kind: Kind::QuickAsk, key: old.quick_ask_shortcut }]);
        assert!(added.is_empty());
    }

    #[test]
    fn aliases_cannot_bypass_conflict_validation() {
        let values = vec![Binding { kind: Kind::QuickAsk, key: "Ctrl+Shift+K".into() }, Binding { kind: Kind::Screenshot, key: "Shift+Control+KeyK".into() }];
        let error = validate(&values).unwrap_err();
        assert!(error.contains("相同"));
        assert!(error.contains("截图"));
    }
}
