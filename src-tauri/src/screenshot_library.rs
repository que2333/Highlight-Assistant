use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};
use uuid::Uuid;

#[derive(Default, Serialize, Deserialize)]
pub struct Library {
    entries: Vec<Entry>,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    path: PathBuf,
    created: u64,
    modified: u128,
    length: u64,
}

#[derive(Serialize)]
pub struct LibraryItem { pub path: String, pub created: u64 }

pub fn timestamp() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

fn modified(metadata: &fs::Metadata) -> u128 {
    metadata.modified().ok().and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map(|time| time.as_millis()).unwrap_or(0)
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let temporary = path.with_extension(format!("{}.part", Uuid::new_v4().simple()));
    fs::write(&temporary, bytes).and_then(|_| fs::rename(&temporary, path)).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        format!("保存图片失败：{error}")
    })
}

impl Library {
    pub fn list(&self) -> Vec<LibraryItem> {
        let mut entries: Vec<_> = self.entries.iter().filter(|entry| self.managed_path(&entry.path)).map(|entry| LibraryItem { path: entry.path.display().to_string(), created: entry.created }).collect();
        entries.sort_by_key(|entry| std::cmp::Reverse(entry.created));
        entries
    }

    pub fn managed_path(&self, path: &Path) -> bool {
        self.entries.iter().any(|entry| entry.path == path && entry.path.is_absolute() && fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file() && metadata.len() == entry.length && modified(&metadata) == entry.modified))
    }

    pub fn read(&self, path: &Path) -> Result<Vec<u8>, String> {
        if !self.managed_path(path) { return Err("图片已被移除或修改，请刷新图库".to_string()); }
        fs::read(path).map_err(|error| error.to_string())
    }

    pub fn remove(&mut self, index: &Path, path: Option<&Path>) -> Result<usize, String> {
        let mut removed = 0;
        let mut failure = None;
        self.entries.retain(|entry| {
            if path.is_some_and(|target| target != entry.path) { return true; }
            let unchanged = entry.path.is_absolute() && fs::symlink_metadata(&entry.path).is_ok_and(|metadata| metadata.is_file() && metadata.len() == entry.length && modified(&metadata) == entry.modified);
            if !unchanged { return false; }
            match fs::remove_file(&entry.path) { Ok(()) => { removed += 1; false }, Err(error) => { failure = Some(error); true } }
        });
        self.persist(index)?;
        if let Some(error) = failure { return Err(format!("部分图片未能删除：{error}")); }
        Ok(removed)
    }

    pub fn load(index: &Path) -> Result<Self, String> {
        match fs::read(index) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| format!("读取截图保存记录失败：{error}")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(format!("读取截图保存记录失败：{error}")),
        }
    }

    fn persist(&self, index: &Path) -> Result<(), String> {
        if let Some(parent) = index.parent() { fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
        let bytes = serde_json::to_vec(self).map_err(|error| error.to_string())?;
        write_atomic(index, &bytes)
    }

    pub fn save(&mut self, index: &Path, dir: &Path, stamp: &str, bytes: &[u8]) -> Result<PathBuf, String> {
        fs::create_dir_all(dir).map_err(|error| format!("无法创建保存文件夹：{error}"))?;
        let path = dir.join(format!("划词助手_{stamp}_{}.png", Uuid::new_v4().simple()));
        write_atomic(&path, bytes)?;
        let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
        self.entries.push(Entry { path: path.clone(), created: timestamp(), modified: modified(&metadata), length: metadata.len() });
        if let Err(error) = self.persist(index) {
            self.entries.pop();
            let _ = fs::remove_file(&path);
            return Err(error);
        }
        Ok(path)
    }

    pub fn cleanup(&mut self, index: &Path, days: u32, now: u64) -> Result<usize, String> {
        if days == 0 { return Ok(0); }
        let cutoff = now.saturating_sub(days as u64 * 86400);
        let mut removed = 0;
        let mut failure = None;
        self.entries.retain(|entry| {
            if entry.created >= cutoff { return true; }
            if !entry.path.is_absolute() { return false; }
            let metadata = match fs::symlink_metadata(&entry.path) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return false,
                Err(error) => { failure = Some(error); return true; }
            };
            if !metadata.is_file() || metadata.len() != entry.length || modified(&metadata) != entry.modified { return false; }
            match fs::remove_file(&entry.path) {
                Ok(()) => { removed += 1; false }
                Err(error) => { failure = Some(error); true }
            }
        });
        self.persist(index)?;
        if let Some(error) = failure { return Err(format!("部分过期截图未能清理，将稍后重试：{error}")); }
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_delete_and_clear_leave_manual_or_replaced_files_intact() {
        let dir = std::env::temp_dir().join(format!("ha-library-clear-{}", Uuid::new_v4()));
        let index = dir.join("library.json");
        let mut library = Library::default();
        let first = library.save(&index, &dir, "first", b"one").unwrap();
        let second = library.save(&index, &dir, "second", b"two").unwrap();
        let modified = library.save(&index, &dir, "modified", b"three").unwrap();
        let manual = dir.join("manual.png");
        fs::write(&manual, b"manual").unwrap(); fs::write(&modified, b"changed by user").unwrap();
        assert_eq!(library.list().len(), 2);
        assert!(library.read(&manual).is_err()); assert!(library.read(&modified).is_err());
        assert_eq!(library.remove(&index, Some(&first)).unwrap(), 1);
        assert!(!first.exists() && second.exists());
        assert_eq!(library.remove(&index, None).unwrap(), 1);
        assert!(manual.exists() && modified.exists());
        assert!(Library::load(&index).unwrap().list().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn retention_only_removes_expired_unchanged_managed_images() {
        let dir = std::env::temp_dir().join(format!("ha-library-{}", Uuid::new_v4()));
        let index = dir.join("library.json");
        let mut library = Library::default();
        let expired = library.save(&index, &dir, "old", b"expired").unwrap();
        let retained = library.save(&index, &dir, "recent", b"recent").unwrap();
        let edited = library.save(&index, &dir, "edited", b"original").unwrap();
        let manual = dir.join("manual.png");
        fs::write(&manual, b"manual export").unwrap();
        fs::write(&edited, b"manually replaced").unwrap();
        library.entries[0].created = 1;
        library.entries[2].created = 1;
        let now = timestamp();
        assert_eq!(library.cleanup(&index, 7, now).unwrap(), 1);
        assert!(!expired.exists());
        assert!(retained.exists() && edited.exists() && manual.exists());
        assert_eq!(Library::load(&index).unwrap().entries.len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn permanent_seven_and_fifteen_day_policies_are_distinct() {
        let dir = std::env::temp_dir().join(format!("ha-library-{}", Uuid::new_v4()));
        let index = dir.join("library.json");
        let mut library = Library::default();
        let image = library.save(&index, &dir, "test", b"png").unwrap();
        library.entries[0].created = 20 * 86400;
        assert_eq!(library.cleanup(&index, 0, 30 * 86400).unwrap(), 0);
        assert_eq!(library.cleanup(&index, 15, 30 * 86400).unwrap(), 0);
        assert!(image.exists());
        assert_eq!(library.cleanup(&index, 7, 30 * 86400).unwrap(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
}
