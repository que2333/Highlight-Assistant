use serde::Serialize;
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionOpenPayload {
    pub action: String,
    pub text: String,
    pub target_lang: String,
    pub reasoning_effort: String,
    pub pinned: bool,
}

struct ActionWindowState {
    context: ActionOpenPayload,
    session_id: String,
    request_id: Option<String>,
}

#[derive(Default)]
pub struct ActionWindows {
    windows: HashMap<String, ActionWindowState>,
}

impl ActionWindows {
    pub fn insert(&mut self, label: String, context: ActionOpenPayload) {
        self.windows.insert(label, ActionWindowState {
            context,
            session_id: String::new(),
            request_id: None,
        });
    }

    pub fn context(&self, label: &str) -> Result<ActionOpenPayload, String> {
        self.windows.get(label).map(|window| window.context.clone()).ok_or_else(|| "结果窗口已关闭".into())
    }

    pub fn labels(&self) -> Vec<String> {
        self.windows.keys().cloned().collect()
    }

    pub fn set_pinned(&mut self, label: &str, pinned: bool) -> Result<bool, String> {
        let window = self.windows.get_mut(label).ok_or("结果窗口已关闭")?;
        let previous = window.context.pinned;
        window.context.pinned = pinned;
        Ok(previous)
    }

    pub fn start_request(&mut self, label: &str, request_id: String, new_session: bool) -> Result<(String, Option<String>), String> {
        let window = self.windows.get_mut(label).ok_or("结果窗口已关闭")?;
        if new_session || window.session_id.is_empty() {
            window.session_id = format!("ses_highlight_action_{}", Uuid::new_v4());
        }
        Ok((window.session_id.clone(), window.request_id.replace(request_id)))
    }

    pub fn remove(&mut self, label: &str) -> Option<String> {
        self.windows.remove(label).and_then(|window| window.request_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context(text: &str) -> ActionOpenPayload {
        ActionOpenPayload {
            action: "explain".into(), text: text.into(), target_lang: "zh-CN".into(),
            reasoning_effort: "low".into(), pinned: true,
        }
    }

    #[test]
    fn results_keep_independent_content_pin_state_and_sessions() {
        let mut windows = ActionWindows::default();
        windows.insert("action-first".into(), context("first selection"));
        windows.insert("action-second".into(), context("second selection"));
        windows.set_pinned("action-first", false).unwrap();
        assert!(!windows.context("action-first").unwrap().pinned);
        assert!(windows.context("action-second").unwrap().pinned);
        assert_eq!(windows.context("action-first").unwrap().text, "first selection");
        assert_eq!(windows.context("action-second").unwrap().text, "second selection");
        let (first_session, _) = windows.start_request("action-first", "request-first".into(), true).unwrap();
        let (second_session, _) = windows.start_request("action-second", "request-second".into(), true).unwrap();
        assert_ne!(first_session, second_session);
        assert_eq!(windows.remove("action-first"), Some("request-first".into()));
        assert!(windows.context("action-first").is_err());
        assert_eq!(windows.context("action-second").unwrap().text, "second selection");
        assert_eq!(windows.labels(), vec!["action-second"]);
    }

    #[test]
    fn regenerating_only_replaces_the_request_in_its_own_window() {
        let mut windows = ActionWindows::default();
        windows.insert("action-first".into(), context("first selection"));
        windows.insert("action-second".into(), context("second selection"));
        let (original_session, _) = windows.start_request("action-first", "request-first".into(), true).unwrap();
        let (second_session, _) = windows.start_request("action-second", "request-second".into(), true).unwrap();
        let (follow_up_session, replaced) = windows.start_request("action-first", "request-follow-up".into(), false).unwrap();
        assert_eq!(original_session, follow_up_session);
        assert_eq!(replaced, Some("request-first".into()));
        let (new_session, replaced) = windows.start_request("action-first", "request-new".into(), true).unwrap();
        assert_ne!(original_session, new_session);
        assert_eq!(replaced, Some("request-follow-up".into()));
        let (same_second_session, _) = windows.start_request("action-second", "request-second-follow-up".into(), false).unwrap();
        assert_eq!(second_session, same_second_session);
        assert_eq!(windows.remove("action-first"), Some("request-new".into()));
        assert_eq!(windows.remove("action-second"), Some("request-second-follow-up".into()));
    }
}
