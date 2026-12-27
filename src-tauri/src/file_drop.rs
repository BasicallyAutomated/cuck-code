//! Files dropped on the window from outside the app (a file manager), on Linux.
//!
//! `WebKitGTK` hands a page a dragged file only as a `text/uri-list` type whose data it withholds: no `Files` type, no
//! `dataTransfer.files`, an empty `getData` (measured with tests/native/specs/desktop-input.e2e.ts on `WebKitGTK` 2.50).
//! So every drop area of the web app (the Upload dialog, the file tree, the composer…) saw nothing. On Linux the main
//! window therefore turns on Tauri's drag-and-drop handler (wry reads the dropped paths from the GTK drag), and this
//! module hands the drop to the page, which turns it back into an HTML drop with real `File`s
//! (src/platform/tauri/file-drop.ts):
//!
//!  - `enter` (names of the dragged regular files) and `leave` go to the page as `app-file-drag` events, delivered by a
//!    script evaluated in the main window, like deep links and panic reports;
//!  - `drop` keeps the dropped files' paths under a fresh id here and tells the page the id, names and sizes, never
//!    the paths;
//!  - the page reads each file's bytes with `read_dropped_file(drop, index)`, which answers only for a kept drop, a
//!    regular file and at most [`MAX_FILE_BYTES`].
//!
//! Folders are left out (counted in `skipped`). Other platforms keep the webview's own HTML drops (`WebView2` and
//! `WKWebView` hand them files), so the handler stays off there and nothing here runs.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use tauri::{DragDropEvent, Manager, Runtime, WebviewWindow};

/// The largest file the page may read from a drop (the uploads it feeds have smaller limits of their own).
pub const MAX_FILE_BYTES: u64 = 1024 * 1024 * 1024;
/// Most files taken from one drop.
const MAX_FILES: usize = 1000;
/// Drops kept for reading: older ones are forgotten.
const KEPT_DROPS: usize = 8;

/// One dropped file as the page sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DroppedFile {
    pub name: String,
    pub size: u64,
}

/// What the page is told.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum PageDrag {
    Enter {
        names: Vec<String>,
    },
    Leave,
    Drop {
        id: u32,
        files: Vec<DroppedFile>,
        skipped: usize,
        x: f64,
        y: f64,
    },
}

#[derive(Default)]
struct Kept {
    next: u32,
    drops: VecDeque<(u32, Vec<PathBuf>)>,
}

/// The drops whose files the page may still read.
#[derive(Default)]
pub struct FileDrops(Mutex<Kept>);

impl FileDrops {
    fn keep(&self, paths: Vec<PathBuf>) -> u32 {
        let mut kept = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        kept.next = kept.next.wrapping_add(1);
        let id = kept.next;
        kept.drops.push_back((id, paths));
        while kept.drops.len() > KEPT_DROPS {
            kept.drops.pop_front();
        }
        id
    }

    fn path(&self, id: u32, index: u32) -> Option<PathBuf> {
        let kept = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let (_, paths) = kept.drops.iter().find(|(kept_id, _)| *kept_id == id)?;
        paths.get(usize::try_from(index).ok()?).cloned()
    }
}

fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map_or_else(String::new, |name| name.to_string_lossy().into_owned())
}

/// The regular files among `paths` (what a drop can hand on), and how many others (folders, links to nothing,
/// URLs a browser dragged) were left out.
fn regular_files(paths: &[PathBuf]) -> (Vec<PathBuf>, usize) {
    let files: Vec<PathBuf> = paths
        .iter()
        .filter(|path| path.is_file())
        .take(MAX_FILES)
        .cloned()
        .collect();
    let skipped = paths.len() - files.len();
    (files, skipped)
}

/// What a window drag event means to the page (None: nothing it needs, or no file in it).
/// The position is the GTK widget's, i.e. logical pixels: on Linux wry reports it as GTK does, whatever Tauri's type says.
fn page_drag(drops: &FileDrops, event: &DragDropEvent) -> Option<PageDrag> {
    match event {
        DragDropEvent::Enter { paths, .. } => {
            let (files, _) = regular_files(paths);
            (!files.is_empty()).then(|| PageDrag::Enter {
                names: files.iter().map(|path| file_name(path)).collect(),
            })
        }
        DragDropEvent::Drop { paths, position } => {
            let (files, skipped) = regular_files(paths);
            if files.is_empty() {
                return Some(PageDrag::Leave);
            }
            let listed = files
                .iter()
                .map(|path| DroppedFile {
                    name: file_name(path),
                    size: std::fs::metadata(path).map_or(0, |meta| meta.len()),
                })
                .collect();
            let id = drops.keep(files);
            Some(PageDrag::Drop {
                id,
                files: listed,
                skipped,
                x: position.x,
                y: position.y,
            })
        }
        DragDropEvent::Leave => Some(PageDrag::Leave),
        _ => None,
    }
}

/// The script that hands a drag to the page.
#[must_use]
pub fn delivery_script(drag: &PageDrag) -> Option<String> {
    let json = serde_json::to_string(drag).ok()?;
    Some(format!(
        "window.dispatchEvent(new CustomEvent('app-file-drag',{{detail:{json}}}));"
    ))
}

/// Hands a window drag event to the page (the window's `on_window_event`).
pub fn on_drag<R: Runtime>(window: &WebviewWindow<R>, drops: &FileDrops, event: &DragDropEvent) {
    let Some(drag) = page_drag(drops, event) else {
        return;
    };
    if let PageDrag::Drop { files, skipped, .. } = &drag {
        log::info!("file_drop.dropped files={} skipped={skipped}", files.len());
    }
    if let Some(script) = delivery_script(&drag)
        && let Err(error) = window.eval(script)
    {
        log::warn!("file_drop.deliver_failed error={error}");
    }
}

/// Why a read was refused, as a code (never a path).
fn read(drops: &FileDrops, drop: u32, index: u32) -> Result<Vec<u8>, &'static str> {
    let path = drops.path(drop, index).ok_or("not-dropped")?;
    let meta = std::fs::metadata(&path).map_err(|_| "unreadable")?;
    if !meta.is_file() {
        return Err("not-a-file");
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err("too-large");
    }
    std::fs::read(&path).map_err(|_| "unreadable")
}

/// The bytes of file `index` of drop `drop` (raw: an `ArrayBuffer` in the page). Read off the main thread.
#[tauri::command]
pub async fn read_dropped_file<R: Runtime>(
    app: tauri::AppHandle<R>,
    drop: u32,
    index: u32,
) -> Result<tauri::ipc::Response, String> {
    read(&app.state::<FileDrops>(), drop, index)
        .map(tauri::ipc::Response::new)
        .map_err(|code| {
            log::warn!("file_drop.read_refused code={code}");
            code.to_owned()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::PhysicalPosition;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("file-drop-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_drop_keeps_its_regular_files_and_the_page_reads_only_those() {
        let dir = temp_dir("keep");
        let file = dir.join("notes.txt");
        std::fs::write(&file, b"hello").unwrap();
        let folder = dir.join("sub");
        std::fs::create_dir_all(&folder).unwrap();
        let drops = FileDrops::default();
        let event = DragDropEvent::Drop {
            paths: vec![file.clone(), folder],
            position: PhysicalPosition::new(20.0, 40.0),
        };
        let Some(PageDrag::Drop {
            id,
            files,
            skipped,
            x,
            y,
        }) = page_drag(&drops, &event)
        else {
            panic!("no drop for the page");
        };
        assert_eq!(
            files,
            vec![DroppedFile {
                name: "notes.txt".into(),
                size: 5
            }]
        );
        assert_eq!((skipped, x, y), (1, 20.0, 40.0));
        assert_eq!(read(&drops, id, 0).unwrap(), b"hello");
        assert_eq!(read(&drops, id, 1), Err("not-dropped"));
        assert_eq!(read(&drops, id + 1, 0), Err("not-dropped"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_drag_without_files_is_nothing_to_the_page() {
        let drops = FileDrops::default();
        let link = DragDropEvent::Enter {
            paths: vec![PathBuf::from("https://example.invalid/page")],
            position: PhysicalPosition::new(0.0, 0.0),
        };
        assert_eq!(page_drag(&drops, &link), None);
        let dropped = DragDropEvent::Drop {
            paths: vec![],
            position: PhysicalPosition::new(0.0, 0.0),
        };
        assert_eq!(page_drag(&drops, &dropped), Some(PageDrag::Leave));
    }

    #[test]
    fn only_the_last_drops_stay_readable() {
        let dir = temp_dir("kept");
        let file = dir.join("a.txt");
        std::fs::write(&file, b"a").unwrap();
        let drops = FileDrops::default();
        let first = drops.keep(vec![file.clone()]);
        for _ in 0..KEPT_DROPS {
            drops.keep(vec![file.clone()]);
        }
        assert_eq!(read(&drops, first, 0), Err("not-dropped"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_page_is_told_by_an_event_never_given_a_path() {
        let script = delivery_script(&PageDrag::Enter {
            names: vec!["a.txt".into()],
        })
        .unwrap();
        assert_eq!(
            script,
            "window.dispatchEvent(new CustomEvent('app-file-drag',{detail:{\"kind\":\"enter\",\"names\":[\"a.txt\"]}}));"
        );
    }
}
