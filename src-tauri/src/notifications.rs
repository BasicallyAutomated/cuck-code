//! Desktop OS notifications (L.21): the local app has no mail and no push of its own, so what should reach the
//! person while they are not looking (an approval waiting, a question, a turn that failed or finished) is shown as an
//! OS notification.
//!
//! Two ways in, one way out:
//!  - the engine (our child, src/engine.rs) writes `desktop-notify <json>` on its stdout, the pipe it already prints
//!    `engine-ready` on (server/features/notifications/desktop.ts); the supervisor's reader hands each line here;
//!  - the webview may call `desktop_notify` (granted in capabilities/local-mode.json).
//!
//! Shown through the OS's own notifier, never a shell: `notify-send` (libnotify) on Linux, a `WinRT` toast through
//! `PowerShell` on Windows, with the text passed as arguments or environment values, never spliced into a command line
//! (so a title cannot run anything). macOS is cut (ledger rule 17). Delivery from the engine is at least once, so an
//! id shown already is dropped; while the app's window has the focus nothing is shown (the person is looking).
//! No crate is added for this: the notifier tools ship with the desktops, and the lockfile's publish-age policy
//! stays untouched.

use serde::Deserialize;
use std::collections::VecDeque;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

/// The engine's stdout line prefix (server/features/notifications/desktop.ts › `DESKTOP_NOTIFY_PREFIX`).
pub const NOTIFY_PREFIX: &str = "desktop-notify ";
pub const TITLE_MAX: usize = 120;
pub const BODY_MAX: usize = 300;
/// How many shown ids are remembered (a repeat inside this many is dropped).
const SEEN_MAX: usize = 256;
/// The categories the engine sends (server/features/activity-recording/payloads.ts › `ATTENTION_CATEGORIES`).
const CATEGORIES: [&str; 6] = ["approval", "question", "failure", "finished", "review", "notice"];

/// One note to show.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct DesktopNote {
    pub id: String,
    pub category: String,
    pub title: String,
    pub body: String,
}

/// The note in a `desktop-notify` line, checked and clipped; None for any other line or a malformed one.
pub fn parse_line(line: &str) -> Option<DesktopNote> {
    let json = line.strip_prefix(NOTIFY_PREFIX)?;
    let note: DesktopNote = serde_json::from_str(json.trim_end()).ok()?;
    checked(note)
}

/// Clips the text, drops control characters, and refuses an empty id or title or an unknown category.
pub fn checked(note: DesktopNote) -> Option<DesktopNote> {
    let id = clip(&note.id, 200);
    let title = clip(&note.title, TITLE_MAX);
    if id.is_empty() || title.is_empty() || !CATEGORIES.contains(&note.category.as_str()) {
        return None;
    }
    Some(DesktopNote {
        id,
        category: note.category,
        title,
        body: clip(&note.body, BODY_MAX),
    })
}

fn clip(text: &str, max: usize) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let flat = flat.trim();
    if flat.chars().count() <= max {
        return flat.to_owned();
    }
    let mut out: String = flat.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// Which notifier the OS has.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Linux,
    Windows,
    Other,
}

impl Os {
    pub const fn current() -> Self {
        if cfg!(target_os = "linux") {
            Self::Linux
        } else if cfg!(windows) {
            Self::Windows
        } else {
            Self::Other
        }
    }
}

/// A notifier process: its program, arguments and the environment values it reads the text from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotifierCommand {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

/// The `WinRT` toast, reading every text from the environment (never from the command line it is part of).
const WINDOWS_TOAST: &str = "$ErrorActionPreference='Stop';\
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;\
$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);\
$t = $x.GetElementsByTagName('text');\
$t.Item(0).AppendChild($x.CreateTextNode($env:CUCK_NOTE_TITLE)) > $null;\
$t.Item(1).AppendChild($x.CreateTextNode($env:CUCK_NOTE_BODY)) > $null;\
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:CUCK_NOTE_APP).Show([Windows.UI.Notifications.ToastNotification]::new($x))";

/// The notifier for `note` on `os` (`app` names the app: its identifier on Windows, its name on Linux); None where
/// there is none (macOS is cut).
pub fn notifier_command(os: Os, app: &str, note: &DesktopNote) -> Option<NotifierCommand> {
    match os {
        Os::Linux => {
            let urgency = if note.category == "failure" || note.category == "approval" {
                "critical"
            } else {
                "normal"
            };
            Some(NotifierCommand {
                program: "notify-send".to_owned(),
                args: vec![
                    format!("--app-name={app}"),
                    format!("--urgency={urgency}"),
                    format!("--category=cuck.{}", note.category),
                    // Everything after `--` is text, even a title that starts with a dash.
                    "--".to_owned(),
                    note.title.clone(),
                    note.body.clone(),
                ],
                env: Vec::new(),
            })
        }
        Os::Windows => Some(NotifierCommand {
            program: "powershell.exe".to_owned(),
            args: vec![
                "-NoProfile".to_owned(),
                "-NonInteractive".to_owned(),
                "-WindowStyle".to_owned(),
                "Hidden".to_owned(),
                "-Command".to_owned(),
                WINDOWS_TOAST.to_owned(),
            ],
            env: vec![
                ("CUCK_NOTE_APP".to_owned(), app.to_owned()),
                ("CUCK_NOTE_TITLE".to_owned(), note.title.clone()),
                ("CUCK_NOTE_BODY".to_owned(), note.body.clone()),
            ],
        }),
        Os::Other => None,
    }
}

/// Whether the app's window has the focus (kept by lib.rs from the window's focus events).
static FOCUSED: AtomicBool = AtomicBool::new(false);
static SEEN: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());

pub fn set_focused(focused: bool) {
    FOCUSED.store(focused, Ordering::SeqCst);
}

/// True the first time `id` is offered (and remembers it); false for a repeat.
pub fn first_time(id: &str) -> bool {
    let Ok(mut seen) = SEEN.lock() else {
        return true;
    };
    if seen.iter().any(|known| known == id) {
        return false;
    }
    if seen.len() >= SEEN_MAX {
        seen.pop_front();
    }
    seen.push_back(id.to_owned());
    true
}

/// What to do with a note now: show it, or why not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Show,
    Repeat,
    Focused,
    NoNotifier,
}

/// Decides a note: a repeat is dropped, a focused window shows nothing, an OS without a notifier shows nothing.
pub fn verdict(os: Os, focused: bool, note: &DesktopNote) -> Verdict {
    if !first_time(&note.id) {
        return Verdict::Repeat;
    }
    if focused {
        return Verdict::Focused;
    }
    if os == Os::Other {
        return Verdict::NoNotifier;
    }
    Verdict::Show
}

/// tauri.conf.json, whose `productName` and `identifier` `pnpm brand:sync` writes from the brand.
const TAURI_CONF_JSON: &str = include_str!("../tauri.conf.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BundleNames {
    product_name: String,
    identifier: String,
}

/// The bundle's names, read once from tauri.conf.json (compiled in: a brand change rebuilds the crate).
fn bundle_names() -> &'static BundleNames {
    static NAMES: std::sync::OnceLock<BundleNames> = std::sync::OnceLock::new();
    NAMES.get_or_init(|| serde_json::from_str(TAURI_CONF_JSON).expect("tauri.conf.json names the bundle"))
}

/// The app's name as notifiers show it (the bundle's identifier on Windows: the toast's `AppUserModelID`).
fn app_name(os: Os) -> &'static str {
    let names = bundle_names();
    if os == Os::Windows {
        &names.identifier
    } else {
        &names.product_name
    }
}

/// Shows `note` (off the caller's thread; the notifier's exit is reaped). Logs codes only, never the text.
pub fn show(note: &DesktopNote) {
    let os = Os::current();
    let decided = verdict(os, FOCUSED.load(Ordering::SeqCst), note);
    if decided != Verdict::Show {
        log::debug!("notify.skipped reason={decided:?}");
        return;
    }
    let Some(spec) = notifier_command(os, app_name(os), note) else {
        return;
    };
    let mut command = Command::new(&spec.program);
    command
        .args(&spec.args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for (key, value) in &spec.env {
        command.env(key, value);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    match command.spawn() {
        Ok(mut child) => {
            let _ = std::thread::Builder::new()
                .name("notify-reap".to_owned())
                .spawn(move || {
                    let _ = child.wait();
                });
        }
        Err(error) => log::warn!("notify.spawn_failed kind={:?}", error.kind()),
    }
}

/// What the webview sent, checked and clipped like the engine's notes.
pub fn accept(note: DesktopNote) -> Result<DesktopNote, String> {
    checked(note).ok_or_else(|| "invalid".to_owned())
}

/// The webview's way in: shows one note, off the UI thread.
#[tauri::command]
pub async fn desktop_notify(note: DesktopNote) -> Result<(), String> {
    let note = accept(note)?;
    tauri::async_runtime::spawn_blocking(move || show(&note))
        .await
        .map_err(|_| "unavailable".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, category: &str, title: &str, body: &str) -> DesktopNote {
        DesktopNote {
            id: id.to_owned(),
            category: category.to_owned(),
            title: title.to_owned(),
            body: body.to_owned(),
        }
    }

    #[test]
    fn parses_the_engines_line_and_nothing_else() {
        let line = r#"desktop-notify {"id":"notification:1","category":"approval","title":"run_command: npm test","body":"Your agent asks"}"#;
        assert_eq!(
            parse_line(line),
            Some(note(
                "notification:1",
                "approval",
                "run_command: npm test",
                "Your agent asks"
            ))
        );
        assert_eq!(parse_line("engine-ready port=4100"), None);
        assert_eq!(parse_line(r#"{"level":30,"msg":"desktop-notify {}"}"#), None);
        assert_eq!(parse_line("desktop-notify not json"), None);
        assert_eq!(
            parse_line(r#"desktop-notify {"id":"x","category":"bogus","title":"t","body":""}"#),
            None,
            "an unknown category is refused"
        );
        assert_eq!(
            parse_line(r#"desktop-notify {"id":"","category":"notice","title":"t","body":""}"#),
            None,
            "an empty id is refused"
        );
    }

    #[test]
    fn clips_and_flattens_the_text() {
        let long = "x".repeat(500);
        let parsed = checked(note("a", "notice", &format!("one\ntwo\u{7}{long}"), &long)).expect("valid");
        assert!(parsed.title.starts_with("one two "));
        assert_eq!(parsed.title.chars().count(), TITLE_MAX);
        assert!(parsed.title.ends_with('…'));
        assert_eq!(parsed.body.chars().count(), BODY_MAX);
        assert!(!parsed.title.chars().any(char::is_control));
    }

    #[test]
    fn linux_passes_the_text_as_arguments_after_the_end_of_options() {
        let spec = notifier_command(
            Os::Linux,
            app_name(Os::Linux),
            &note("a", "failure", "-rf; $(boom)", "body"),
        )
        .expect("linux");
        assert_eq!(spec.program, "notify-send");
        let end = spec.args.iter().position(|a| a == "--").expect("--");
        assert_eq!(&spec.args[end + 1..], ["-rf; $(boom)", "body"]);
        assert!(spec.args.contains(&"--urgency=critical".to_owned()));
        assert_eq!(spec.env.len(), 0, "no environment values on Linux");
    }

    #[test]
    fn windows_reads_the_text_from_the_environment_never_the_command_line() {
        let spec = notifier_command(
            Os::Windows,
            app_name(Os::Windows),
            &note("a", "finished", "'; Remove-Item C:\\", "b"),
        )
        .expect("windows");
        assert_eq!(spec.program, "powershell.exe");
        assert!(
            spec.args.iter().all(|arg| !arg.contains("Remove-Item")),
            "the title never reaches the script"
        );
        assert!(
            spec.env
                .contains(&("CUCK_NOTE_TITLE".to_owned(), "'; Remove-Item C:\\".to_owned()))
        );
        assert!(
            spec.env
                .contains(&("CUCK_NOTE_APP".to_owned(), app_name(Os::Windows).to_owned()))
        );
        assert_eq!(notifier_command(Os::Other, "x", &note("a", "notice", "t", "b")), None);
    }

    #[test]
    fn a_repeat_and_a_focused_window_show_nothing() {
        let first = note("verdict:1", "approval", "t", "b");
        assert_eq!(verdict(Os::Linux, false, &first), Verdict::Show);
        assert_eq!(
            verdict(Os::Linux, false, &first),
            Verdict::Repeat,
            "at-least-once delivery: one id once"
        );
        assert_eq!(
            verdict(Os::Linux, true, &note("verdict:2", "notice", "t", "b")),
            Verdict::Focused
        );
        assert_eq!(
            verdict(Os::Other, false, &note("verdict:3", "notice", "t", "b")),
            Verdict::NoNotifier
        );
    }

    #[test]
    fn the_command_refuses_what_the_engine_would_refuse() {
        assert_eq!(accept(note("", "notice", "t", "b")), Err("invalid".to_owned()));
        assert_eq!(accept(note("command:1", "bogus", "t", "b")), Err("invalid".to_owned()));
        assert_eq!(
            accept(note("command:2", "notice", " \n ", "b")),
            Err("invalid".to_owned())
        );
        assert_eq!(
            accept(note("command:3", "question", "Asks you", "b")),
            Ok(note("command:3", "question", "Asks you", "b"))
        );
    }
}
