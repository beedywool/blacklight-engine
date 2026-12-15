//! Blacklight Hub's logic, without Tauri, so it builds and tests anywhere (no WebKitGTK needed):
//! projects, tasks, engine releases, the module registry. The app (`src-tauri/src`) only maps
//! these to commands.
pub mod env;
pub mod icons;
pub mod project;
pub mod remote;
pub mod service;
pub mod store;
pub mod tasks;
pub mod types;
