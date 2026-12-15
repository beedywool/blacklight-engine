//! The hub's own state: the projects it lists and its settings, in one JSON file of the app's data
//! folder. Written whole on every change (it is small); a file that cannot be read starts empty
//! instead of stopping the hub.
use crate::project::ProjectEntry;
use crate::types::{now, HubSettings};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Default)]
struct State {
    #[serde(default)]
    projects: Vec<ProjectEntry>,
    settings: Option<HubSettings>,
}

pub struct HubStore {
    file: PathBuf,
    projects: Vec<ProjectEntry>,
    settings: HubSettings,
}

pub const NOT_LISTED: &str = "This project is no longer in the hub. Add it again.";

impl HubStore {
    pub fn open(file: PathBuf, defaults: HubSettings) -> Self {
        let state: State = fs::read_to_string(&file)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        Self {
            file,
            projects: state.projects,
            settings: state.settings.unwrap_or(defaults),
        }
    }

    pub fn projects(&self) -> &[ProjectEntry] {
        &self.projects
    }

    pub fn settings(&self) -> HubSettings {
        self.settings.clone()
    }

    pub fn find(&self, id: &str) -> Result<ProjectEntry, String> {
        self.projects
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| NOT_LISTED.to_string())
    }

    /// Adds a game folder, or returns its entry when the hub already lists it.
    pub fn add(&mut self, path: &Path) -> Result<ProjectEntry, String> {
        let full = path.to_string_lossy().to_string();
        if let Some(known) = self.projects.iter().find(|p| p.path == full) {
            return Ok(known.clone());
        }
        let entry = ProjectEntry {
            id: uuid::Uuid::new_v4().to_string(),
            path: full,
            added_at: now(),
            opened_at: None,
        };
        self.projects.push(entry.clone());
        self.save()?;
        Ok(entry)
    }

    /// Takes a project out of the list; its folder stays as it is.
    pub fn remove(&mut self, id: &str) -> Result<(), String> {
        self.projects.retain(|p| p.id != id);
        self.save()
    }

    pub fn touch(&mut self, id: &str) -> Result<(), String> {
        let entry = self
            .projects
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or(NOT_LISTED)?;
        entry.opened_at = Some(now());
        self.save()
    }

    pub fn set_projects_dir(&mut self, dir: String) -> Result<HubSettings, String> {
        self.settings.projects_dir = dir;
        self.save()?;
        Ok(self.settings())
    }

    fn save(&self) -> Result<(), String> {
        let fail = |e: std::io::Error| {
            format!("Cannot save the hub's list in {}: {e}", self.file.display())
        };
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir).map_err(fail)?;
        }
        let state = State {
            projects: self.projects.clone(),
            settings: Some(self.settings.clone()),
        };
        let text = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())? + "\n";
        // Written next to it then renamed: a crash mid-write never leaves half a file.
        let temp = self.file.with_extension("json.tmp");
        fs::write(&temp, text).map_err(fail)?;
        fs::rename(&temp, &self.file).map_err(fail)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn defaults() -> HubSettings {
        HubSettings {
            projects_dir: "/home/me/Blacklight Projects".into(),
        }
    }

    #[test]
    fn keeps_projects_and_settings_across_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("data/hub.json");
        let mut store = HubStore::open(file.clone(), defaults());
        let a = store.add(Path::new("/games/a")).unwrap();
        assert_eq!(
            store.add(Path::new("/games/a")).unwrap().id,
            a.id,
            "added twice, listed once"
        );
        store.add(Path::new("/games/b")).unwrap();
        store.touch(&a.id).unwrap();
        store.set_projects_dir("/elsewhere".into()).unwrap();
        let again = HubStore::open(file, defaults());
        assert_eq!(again.projects().len(), 2);
        assert!(again.find(&a.id).unwrap().opened_at.is_some());
        assert_eq!(again.settings().projects_dir, "/elsewhere");
    }

    #[test]
    fn remove_and_unknown_ids() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = HubStore::open(dir.path().join("hub.json"), defaults());
        let a = store.add(Path::new("/games/a")).unwrap();
        store.remove(&a.id).unwrap();
        assert_eq!(store.find(&a.id).unwrap_err(), NOT_LISTED);
    }

    #[test]
    fn a_broken_file_starts_empty() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("hub.json");
        fs::write(&file, "{ not json").unwrap();
        let store = HubStore::open(file, defaults());
        assert!(store.projects().is_empty());
        assert_eq!(store.settings(), defaults());
    }
}
