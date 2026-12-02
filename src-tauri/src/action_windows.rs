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
    pub image: Option<String>,
}

struct ActionWindowState {
    context: ActionOpenPayload,
    session_id: String,
    request_id: Option<String>,
}

struct PreparedWindow {
    label: String,
    ready: bool,
}

#[derive(Default)]
pub struct ActionWindows {
    windows: HashMap<String, ActionWindowState>,
    prepared: Option<PreparedWindow>,
}

impl ActionWindows {
    /// Keep at most one unused webview. It has no selection or AI request yet.
    pub fn reserve_prepared(&mut self, label: String) -> bool {
        if self.prepared.is_some() { return false; }
        self.prepared = Some(PreparedWindow { label, ready: false });
        true
    }

    /// Called only after the frontend has loaded settings and installed listeners.
    pub fn ready(&mut self, label: &str) -> Result<Option<ActionOpenPayload>, String> {
        if let Some(prepared) = self.prepared.as_mut().filter(|window| window.label == label) {
            prepared.ready = true;
            return Ok(None);
        }
        self.context(label).map(Some)
    }

    pub fn claim_prepared(&mut self, context: ActionOpenPayload) -> Option<String> {
        if !self.prepared.as_ref().is_some_and(|window| window.ready) { return None; }
        let label = self.prepared.take()?.label;
        self.insert(label.clone(), context);
        Some(label)
    }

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
        if self.prepared.as_ref().is_some_and(|window| window.label == label) {
            self.prepared = None;
        }
        self.windows.remove(label).and_then(|window| window.request_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context(text: &str) -> ActionOpenPayload {
        ActionOpenPayload {
            action: "explain".into(), text: text.into(), target_lang: "zh-CN".into(),
            reasoning_effort: "low".into(), pinned: true, image: None,
        }
    }

    #[test]
    fn screenshot_results_keep_their_own_image_for_regeneration() {
        let mut windows = ActionWindows::default();
        let mut first = context("截图");
        first.image = Some("data:image/png;base64,Zmlyc3Q=".into());
        let mut second = context("截图");
        second.image = Some("data:image/png;base64,c2Vjb25k".into());
        windows.insert("image-first".into(), first);
        windows.insert("image-second".into(), second);
        windows.start_request("image-first", "translate-ja".into(), true).unwrap();
        windows.remove("image-second");
        assert_eq!(windows.context("image-first").unwrap().image.as_deref(), Some("data:image/png;base64,Zmlyc3Q="));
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

    #[test]
    fn prepared_window_waits_for_listeners_and_is_claimed_only_once() {
        let mut windows = ActionWindows::default();
        assert!(windows.reserve_prepared("action-prepared".into()));
        assert!(!windows.reserve_prepared("action-extra".into()));
        assert!(windows.claim_prepared(context("too early")).is_none());
        assert!(windows.labels().is_empty());
        assert!(windows.start_request("action-prepared", "unexpected".into(), true).is_err());
        assert!(windows.ready("action-prepared").unwrap().is_none());
        assert_eq!(windows.claim_prepared(context("selected text")), Some("action-prepared".into()));
        assert!(windows.claim_prepared(context("second click")).is_none());
        assert_eq!(windows.ready("action-prepared").unwrap().unwrap().text, "selected text");
    }

    #[test]
    fn replenishing_does_not_reuse_an_open_result_or_change_its_request() {
        let mut windows = ActionWindows::default();
        windows.reserve_prepared("action-first".into());
        windows.ready("action-first").unwrap();
        windows.claim_prepared(context("first"));
        let (session, _) = windows.start_request("action-first", "request-first".into(), true).unwrap();
        assert!(windows.reserve_prepared("action-next".into()));
        windows.ready("action-next").unwrap();
        assert_eq!(windows.claim_prepared(context("next")), Some("action-next".into()));
        assert_eq!(windows.context("action-first").unwrap().text, "first");
        let (same_session, previous) = windows.start_request("action-first", "follow-up".into(), false).unwrap();
        assert_eq!(session, same_session);
        assert_eq!(previous, Some("request-first".into()));
        assert_eq!(windows.remove("action-first"), Some("follow-up".into()));
        assert_eq!(windows.context("action-next").unwrap().text, "next");
    }

    #[test]
    fn failed_preparation_can_retry_without_removing_a_different_spare() {
        let mut windows = ActionWindows::default();
        windows.reserve_prepared("action-failed".into());
        windows.remove("action-failed");
        assert!(windows.reserve_prepared("action-retry".into()));
        windows.remove("action-failed");
        assert!(!windows.reserve_prepared("action-duplicate".into()));
        assert!(windows.ready("action-failed").is_err());
        windows.ready("action-retry").unwrap();
        assert_eq!(windows.claim_prepared(context("retry")), Some("action-retry".into()));
    }
}
