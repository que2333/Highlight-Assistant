use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::watch;
use uuid::Uuid;

const PREPARED_IDLE_DELAY: Duration = Duration::from_secs(15);
type PreparationResult = Option<Result<(), String>>;
pub type ImageResult = Option<Result<Arc<String>, String>>;

#[derive(Debug, Clone)]
pub struct ActionImage(pub watch::Receiver<ImageResult>);

impl ActionImage {
    pub async fn resolve(mut self) -> Result<Arc<String>, String> {
        loop {
            if let Some(result) = self.0.borrow().clone() { return result; }
            self.0.changed().await.map_err(|_| "截图处理未完成，请重新截图".to_string())?;
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionOpenPayload {
    pub action: String,
    pub text: String,
    pub target_lang: String,
    pub reasoning_effort: String,
    pub pinned: bool,
    pub has_image: bool,
    #[serde(skip_serializing)]
    pub image: Option<ActionImage>,
}

struct ActionWindowState {
    context: ActionOpenPayload,
    session_id: String,
    request_id: Option<String>,
    opened_at: std::time::Instant,
    first_frame_logged: bool,
}

struct PreparedWindow {
    label: String,
    last_used: Instant,
    built: watch::Sender<PreparationResult>,
}

#[derive(Default)]
pub struct ActionWindows {
    windows: HashMap<String, ActionWindowState>,
    prepared: Option<PreparedWindow>,
}

impl ActionWindows {
    pub fn reserve_prepared(&mut self, label: String, now: Instant) -> Option<watch::Sender<PreparationResult>> {
        if let Some(prepared) = self.prepared.as_mut() {
            prepared.last_used = now;
            return None;
        }
        let (built, _) = watch::channel(None);
        self.prepared = Some(PreparedWindow { label, last_used: now, built: built.clone() });
        Some(built)
    }

    pub fn claim_prepared(&mut self, context: ActionOpenPayload) -> Option<(String, watch::Receiver<PreparationResult>)> {
        let prepared = self.prepared.take()?;
        let built = prepared.built.subscribe();
        self.insert(prepared.label.clone(), context);
        Some((prepared.label, built))
    }

    pub fn expire_prepared(&mut self, now: Instant, selecting: bool) -> Option<String> {
        let prepared = self.prepared.as_mut()?;
        if selecting { prepared.last_used = now; }
        if now.duration_since(prepared.last_used) < PREPARED_IDLE_DELAY { return None; }
        self.prepared.take().map(|prepared| prepared.label)
    }

    pub fn contains(&self, label: &str) -> bool {
        self.windows.contains_key(label) || self.prepared.as_ref().is_some_and(|prepared| prepared.label == label)
    }

    pub fn ready(&mut self, label: &str) -> Result<Option<ActionOpenPayload>, String> {
        if self.prepared.as_ref().is_some_and(|prepared| prepared.label == label) { return Ok(None); }
        if let Some(window) = self.windows.get(label) {
            eprintln!("[action-window] ready_ms={}", window.opened_at.elapsed().as_millis());
        }
        self.context(label).map(Some)
    }

    pub fn insert(&mut self, label: String, context: ActionOpenPayload) {
        self.windows.insert(label, ActionWindowState {
            context,
            session_id: String::new(),
            request_id: None,
            opened_at: std::time::Instant::now(),
            first_frame_logged: false,
        });
    }

    pub fn presented(&mut self, label: &str) {
        if let Some(window) = self.windows.get_mut(label).filter(|window| !window.first_frame_logged) {
            window.first_frame_logged = true;
            eprintln!("[action-window] content_ms={}", window.opened_at.elapsed().as_millis());
        }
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

    pub fn request_is_current(&self, label: &str, request_id: &str) -> bool {
        self.windows.get(label).is_some_and(|window| window.request_id.as_deref() == Some(request_id))
    }

    pub fn cancel_request(&mut self, request_id: &str) {
        for window in self.windows.values_mut() {
            if window.request_id.as_deref() == Some(request_id) { window.request_id = None; }
        }
    }

    pub fn remove(&mut self, label: &str) -> Option<String> {
        if self.prepared.as_ref().is_some_and(|prepared| prepared.label == label) { self.prepared = None; }
        self.windows.remove(label).and_then(|window| window.request_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context(text: &str) -> ActionOpenPayload {
        ActionOpenPayload {
            action: "explain".into(), text: text.into(), target_lang: "zh-CN".into(),
            reasoning_effort: "low".into(), pinned: true, has_image: false, image: None,
        }
    }

    #[tokio::test]
    async fn screenshot_results_keep_their_own_image_for_regeneration() {
        let mut windows = ActionWindows::default();
        let mut first = context("截图");
        let (first_encoded, first_image) = watch::channel(None);
        first.has_image = true;
        first.image = Some(ActionImage(first_image));
        let mut second = context("截图");
        let (_, second_image) = watch::channel(Some(Ok(Arc::new("second image".into()))));
        second.has_image = true;
        second.image = Some(ActionImage(second_image));
        windows.insert("image-first".into(), first);
        windows.insert("image-second".into(), second);
        windows.start_request("image-first", "translate-ja".into(), true).unwrap();
        windows.remove("image-second");
        first_encoded.send_replace(Some(Ok(Arc::new("first image".into()))));
        let context = windows.context("image-first").unwrap();
        let payload = serde_json::to_string(&context).unwrap();
        assert!(payload.contains("\"hasImage\":true"));
        assert!(!payload.contains("first image"));
        assert_eq!(context.image.unwrap().resolve().await.unwrap().as_str(), "first image");
    }

    #[tokio::test]
    async fn image_processing_failure_reaches_waiters_without_starting_a_text_request() {
        let (encoded, receiver) = watch::channel(None);
        encoded.send_replace(Some(Err("encoding failed".into())));
        assert_eq!(ActionImage(receiver).resolve().await.unwrap_err(), "encoding failed");
        let (encoded, receiver) = watch::channel(None);
        drop(encoded);
        assert!(ActionImage(receiver).resolve().await.is_err());
    }

    #[test]
    fn canceled_replaced_or_closed_image_requests_cannot_start_after_encoding() {
        let mut windows = ActionWindows::default();
        windows.insert("first".into(), context("image"));
        windows.start_request("first", "old".into(), true).unwrap();
        windows.start_request("first", "new".into(), true).unwrap();
        assert!(!windows.request_is_current("first", "old"));
        assert!(windows.request_is_current("first", "new"));
        windows.cancel_request("new");
        assert!(!windows.request_is_current("first", "new"));
        windows.start_request("first", "last".into(), true).unwrap();
        windows.remove("first");
        assert!(!windows.request_is_current("first", "last"));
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
    fn cold_window_receives_its_context_only_after_it_exists() {
        let mut windows = ActionWindows::default();
        assert!(windows.ready("action-cold").is_err());
        assert!(windows.labels().is_empty());
        windows.insert("action-cold".into(), context("selected text"));
        assert_eq!(windows.ready("action-cold").unwrap().unwrap().text, "selected text");
        windows.remove("action-cold");
        assert!(windows.ready("action-cold").is_err());
    }

    #[test]
    fn selection_prepares_only_one_window_without_starting_a_request() {
        let mut windows = ActionWindows::default();
        let now = Instant::now();
        let built = windows.reserve_prepared("action-prepared".into(), now).unwrap();
        assert!(windows.reserve_prepared("action-extra".into(), now).is_none());
        assert!(windows.ready("action-prepared").unwrap().is_none());
        assert!(windows.labels().is_empty());
        assert!(windows.start_request("action-prepared", "unexpected".into(), true).is_err());
        let (label, state) = windows.claim_prepared(context("latest selection")).unwrap();
        assert_eq!(label, "action-prepared");
        assert!(state.borrow().is_none());
        built.send_replace(Some(Ok(())));
        assert_eq!(*state.borrow(), Some(Ok(())));
        assert!(windows.claim_prepared(context("second result")).is_none());
        assert_eq!(windows.ready(&label).unwrap().unwrap().text, "latest selection");
    }

    #[test]
    fn an_unused_preparation_expires_but_open_results_do_not() {
        let mut windows = ActionWindows::default();
        let now = Instant::now();
        windows.reserve_prepared("action-idle".into(), now);
        assert!(windows.expire_prepared(now + PREPARED_IDLE_DELAY, true).is_none());
        assert!(windows.expire_prepared(now + PREPARED_IDLE_DELAY * 2 - Duration::from_millis(1), false).is_none());
        assert_eq!(windows.expire_prepared(now + PREPARED_IDLE_DELAY * 2, false), Some("action-idle".into()));
        assert!(!windows.contains("action-idle"));
        windows.reserve_prepared("action-used".into(), now);
        windows.claim_prepared(context("keep this result"));
        assert!(windows.expire_prepared(now + PREPARED_IDLE_DELAY * 3, false).is_none());
        assert_eq!(windows.context("action-used").unwrap().text, "keep this result");
    }

    #[test]
    fn a_failed_preparation_reports_its_error_and_can_be_retried() {
        let mut windows = ActionWindows::default();
        let now = Instant::now();
        let built = windows.reserve_prepared("action-failed".into(), now).unwrap();
        let (_, state) = windows.claim_prepared(context("first")).unwrap();
        built.send_replace(Some(Err("creation failed".into())));
        assert_eq!(*state.borrow(), Some(Err("creation failed".into())));
        windows.remove("action-failed");
        assert!(windows.reserve_prepared("action-retry".into(), now).is_some());
        windows.remove("action-failed");
        assert!(windows.contains("action-retry"));
    }

    #[test]
    fn opening_another_result_does_not_reuse_an_open_window_or_change_its_request() {
        let mut windows = ActionWindows::default();
        windows.insert("action-first".into(), context("first"));
        let (session, _) = windows.start_request("action-first", "request-first".into(), true).unwrap();
        windows.insert("action-next".into(), context("next"));
        assert_eq!(windows.context("action-first").unwrap().text, "first");
        let (same_session, previous) = windows.start_request("action-first", "follow-up".into(), false).unwrap();
        assert_eq!(session, same_session);
        assert_eq!(previous, Some("request-first".into()));
        assert_eq!(windows.remove("action-first"), Some("follow-up".into()));
        assert_eq!(windows.context("action-next").unwrap().text, "next");
    }

    #[test]
    fn a_failed_creation_does_not_remove_a_different_result() {
        let mut windows = ActionWindows::default();
        windows.insert("action-failed".into(), context("first"));
        windows.remove("action-failed");
        windows.insert("action-retry".into(), context("retry"));
        windows.remove("action-failed");
        assert!(windows.ready("action-failed").is_err());
        assert_eq!(windows.ready("action-retry").unwrap().unwrap().text, "retry");
    }
}
