//! The project root on disk, with the symlink half of confinement (`packages/tool-host/src/node/fs.ts`). Every path
//! is resolved component by component (lstat, readlink — never trusting the OS to follow a link for us): a link is
//! followed where the operation follows links, its target resolved like the kernel would, and the result must stay
//! under the root's real path, or the call fails with `outside_root`. A dangling link is resolved too, so writing
//! through `link → /etc/x` is refused rather than creating `/etc/x`. Writes open with `O_NOFOLLOW` where the
//! platform has it, so a link swapped in after the check is not followed either.
//!
//! Known limit (docs/coding-architecture.md): another process racing renames inside the project between the check
//! and the operation is out of scope; the host guards against the model, not a hostile local process.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs::{self, Metadata, OpenOptions};
use std::io::{self, ErrorKind, Write as _};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::protocol::{ErrorCode, ToolError, ToolResult};

const MAX_HOPS: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Dir,
    Symlink,
    Other,
}

impl EntryKind {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Dir => "dir",
            Self::Symlink => "symlink",
            Self::Other => "other",
        }
    }

    fn of(file_type: fs::FileType) -> Self {
        if file_type.is_symlink() {
            Self::Symlink
        } else if file_type.is_dir() {
            Self::Dir
        } else if file_type.is_file() {
            Self::File
        } else {
            Self::Other
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FsStat {
    pub kind: EntryKind,
    pub size: u64,
    pub mtime_ms: u64,
}

impl FsStat {
    fn of(metadata: &Metadata) -> Self {
        let kind = EntryKind::of(metadata.file_type());
        let mtime_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |duration| duration.as_millis() as u64);
        Self {
            kind,
            size: if kind == EntryKind::File { metadata.len() } else { 0 },
            mtime_ms,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dirent {
    pub name: String,
    pub kind: EntryKind,
}

/// errno names for `details.errno` (the reference reports Node's names).
fn errno_name(error: &io::Error) -> String {
    #[cfg(unix)]
    {
        let name = match error.raw_os_error() {
            Some(libc::ENOENT) => "ENOENT",
            Some(libc::EEXIST) => "EEXIST",
            Some(libc::ENOTDIR) => "ENOTDIR",
            Some(libc::EISDIR) => "EISDIR",
            Some(libc::ENOTEMPTY) => "ENOTEMPTY",
            Some(libc::EACCES) => "EACCES",
            Some(libc::EPERM) => "EPERM",
            Some(libc::EBUSY) => "EBUSY",
            Some(libc::EXDEV) => "EXDEV",
            Some(libc::EROFS) => "EROFS",
            Some(libc::ENOSPC) => "ENOSPC",
            Some(libc::ELOOP) => "ELOOP",
            Some(libc::ENAMETOOLONG) => "ENAMETOOLONG",
            Some(libc::EINVAL) => "EINVAL",
            _ => "",
        };
        if !name.is_empty() {
            return name.to_owned();
        }
    }
    match error.kind() {
        ErrorKind::NotFound => "ENOENT".to_owned(),
        ErrorKind::AlreadyExists => "EEXIST".to_owned(),
        ErrorKind::PermissionDenied => "EACCES".to_owned(),
        ErrorKind::DirectoryNotEmpty => "ENOTEMPTY".to_owned(),
        kind => format!("{kind:?}"),
    }
}

fn is_loop(error: &io::Error) -> bool {
    #[cfg(unix)]
    {
        error.raw_os_error() == Some(libc::ELOOP)
    }
    #[cfg(not(unix))]
    {
        let _ = error;
        false
    }
}

/// An OS error as a tool error (`ERRNO_CODES` in the dispatcher).
#[must_use]
pub fn io_error(error: &io::Error) -> ToolError {
    let errno = errno_name(error);
    let code = match error.kind() {
        ErrorKind::NotFound => ErrorCode::NotFound,
        ErrorKind::AlreadyExists => ErrorCode::AlreadyExists,
        ErrorKind::NotADirectory => ErrorCode::NotADirectory,
        ErrorKind::IsADirectory => ErrorCode::IsADirectory,
        _ if is_loop(error) => ErrorCode::OutsideRoot,
        _ => ErrorCode::IoError,
    };
    ToolError::new(code, format!("file system error {errno}")).with("errno", errno)
}

fn missing(error: &io::Error) -> bool {
    matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory)
}

/// The confined file system of one root.
#[derive(Debug, Clone)]
pub struct RootFs {
    /// The root's real path (symlinks in it resolved once, at creation).
    root: PathBuf,
}

impl RootFs {
    /// # Errors
    /// When the root does not exist or is not a directory.
    pub fn new(root: &Path) -> io::Result<Self> {
        let real = fs::canonicalize(root)?;
        if !fs::metadata(&real)?.is_dir() {
            return Err(io::Error::new(
                ErrorKind::NotADirectory,
                "tool host root is not a directory",
            ));
        }
        Ok(Self {
            root: strip_verbatim(real),
        })
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn inside(&self, abs: &Path) -> bool {
        abs.starts_with(&self.root)
    }

    /// Resolves `rel` under the root, following links (the final one only when `follow_final`).
    fn resolve(&self, rel: &str, follow_final: bool) -> ToolResult<PathBuf> {
        let mut pending: VecDeque<OsString> = if rel == "." {
            VecDeque::new()
        } else {
            rel.split('/').map(OsString::from).collect()
        };
        let mut current = self.root.clone();
        let mut hops = 0;
        let mut is_missing = false;
        while let Some(segment) = pending.pop_front() {
            if segment.is_empty() || segment == "." {
                continue;
            }
            if segment == ".." {
                current.pop();
                continue;
            }
            let next = current.join(&segment);
            if is_missing {
                current = next;
                continue;
            }
            let metadata = match fs::symlink_metadata(&next) {
                Ok(metadata) => metadata,
                Err(error) if missing(&error) => {
                    is_missing = true;
                    current = next;
                    continue;
                }
                Err(error) => return Err(io_error(&error)),
            };
            if metadata.file_type().is_symlink() && (!pending.is_empty() || follow_final) {
                hops += 1;
                if hops > MAX_HOPS {
                    return Err(ToolError::new(ErrorCode::OutsideRoot, "too many symlink hops"));
                }
                let target = fs::read_link(&next).map_err(|error| io_error(&error))?;
                let mut parts: Vec<OsString> = Vec::new();
                let mut base: Option<PathBuf> = None;
                for component in target.components() {
                    match component {
                        Component::Prefix(prefix) => base = Some(PathBuf::from(prefix.as_os_str())),
                        Component::RootDir => {
                            let mut root = base.take().unwrap_or_default();
                            root.push(Component::RootDir.as_os_str());
                            base = Some(root);
                        }
                        Component::CurDir => {}
                        Component::ParentDir => parts.push(OsString::from("..")),
                        Component::Normal(name) => parts.push(name.to_os_string()),
                    }
                }
                if let Some(base) = base {
                    current = base;
                }
                for part in parts.into_iter().rev() {
                    pending.push_front(part);
                }
                continue;
            }
            if !metadata.is_dir() && !pending.is_empty() {
                return Err(ToolError::new(ErrorCode::NotADirectory, "not a directory"));
            }
            current = next;
        }
        Ok(current)
    }

    /// The confined absolute path: the entry itself (`follow_final` false) or what it points to.
    fn path(&self, rel: &str, follow_final: bool) -> ToolResult<PathBuf> {
        let outside = || ToolError::new(ErrorCode::OutsideRoot, "the path resolves outside the project root");
        if follow_final || rel == "." {
            let abs = self.resolve(rel, true)?;
            if !self.inside(&abs) {
                return Err(outside());
            }
            return Ok(abs);
        }
        let (parent, name) = rel.rsplit_once('/').unwrap_or((".", rel));
        let parent = self.resolve(parent, true)?;
        if !self.inside(&parent) {
            return Err(outside());
        }
        Ok(parent.join(name))
    }

    /// The entry itself; None when it does not exist.
    ///
    /// # Errors
    /// `outside_root` (its parent chain leaves the root), `not_a_directory`, `io_error`.
    pub fn lstat(&self, rel: &str) -> ToolResult<Option<FsStat>> {
        let abs = self.path(rel, false)?;
        match fs::symlink_metadata(&abs) {
            Ok(metadata) => Ok(Some(FsStat::of(&metadata))),
            Err(error) if missing(&error) => Ok(None),
            Err(error) => Err(io_error(&error)),
        }
    }

    /// What the path points to; None when it does not exist.
    ///
    /// # Errors
    /// `outside_root`, `io_error`.
    pub fn stat(&self, rel: &str) -> ToolResult<Option<FsStat>> {
        let abs = match self.path(rel, true) {
            Ok(abs) => abs,
            Err(error) if error.code == ErrorCode::NotADirectory => return Ok(None),
            Err(error) => return Err(error),
        };
        match fs::metadata(&abs) {
            Ok(metadata) => Ok(Some(FsStat::of(&metadata))),
            Err(error) if missing(&error) => Ok(None),
            Err(error) => Err(io_error(&error)),
        }
    }

    /// # Errors
    /// `outside_root`, `not_found`, `is_a_directory`, `io_error`.
    pub fn read_file(&self, rel: &str) -> ToolResult<Vec<u8>> {
        let abs = self.path(rel, true)?;
        match fs::read(&abs) {
            Ok(bytes) => Ok(bytes),
            Err(error) if error.kind() == ErrorKind::IsADirectory => {
                Err(ToolError::new(ErrorCode::IsADirectory, "is a directory"))
            }
            Err(error) if missing(&error) => Err(ToolError::new(ErrorCode::NotFound, "no such file")),
            Err(error) => Err(io_error(&error)),
        }
    }

    /// `length` bytes from `offset` (fewer at the end of the file), without reading the rest.
    ///
    /// # Errors
    /// `outside_root`, `not_found`, `is_a_directory`, `io_error`.
    pub fn read_range(&self, rel: &str, offset: u64, length: usize) -> ToolResult<Vec<u8>> {
        use std::io::{Read as _, Seek as _, SeekFrom};
        let abs = self.path(rel, true)?;
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt as _;
            options.custom_flags(libc::O_NOFOLLOW);
        }
        let result = options.open(&abs).and_then(|mut file| {
            file.seek(SeekFrom::Start(offset))?;
            let mut bytes = Vec::new();
            file.take(length as u64).read_to_end(&mut bytes)?;
            Ok(bytes)
        });
        match result {
            Ok(bytes) => Ok(bytes),
            Err(error) if error.kind() == ErrorKind::IsADirectory => {
                Err(ToolError::new(ErrorCode::IsADirectory, "is a directory"))
            }
            Err(error) if missing(&error) => Err(ToolError::new(ErrorCode::NotFound, "no such file")),
            Err(error) => Err(io_error(&error)),
        }
    }

    /// Creates missing parent directories when `create_dirs`.
    ///
    /// # Errors
    /// `outside_root` (also when the file became a symlink), `is_a_directory`, `not_found`, `io_error`.
    pub fn write_file(&self, rel: &str, data: &[u8], create_dirs: bool) -> ToolResult<()> {
        let abs = self.path(rel, true)?;
        if create_dirs && let Some(parent) = abs.parent() {
            fs::create_dir_all(parent).map_err(|error| io_error(&error))?;
        }
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt as _;
            options.custom_flags(libc::O_NOFOLLOW);
        }
        let result = options.open(&abs).and_then(|mut file| file.write_all(data));
        match result {
            Ok(()) => Ok(()),
            Err(error) if is_loop(&error) => Err(ToolError::new(ErrorCode::OutsideRoot, "the file became a symlink")),
            Err(error) if error.kind() == ErrorKind::IsADirectory => {
                Err(ToolError::new(ErrorCode::IsADirectory, "is a directory"))
            }
            Err(error) if missing(&error) => Err(ToolError::new(
                ErrorCode::NotFound,
                "the parent directory does not exist",
            )),
            Err(error) => Err(io_error(&error)),
        }
    }

    /// # Errors
    /// `outside_root`, `not_found`, `not_a_directory`, `io_error`.
    pub fn read_dir(&self, rel: &str) -> ToolResult<Vec<Dirent>> {
        let abs = self.path(rel, true)?;
        let entries = fs::read_dir(&abs).map_err(|error| io_error(&error))?;
        let mut out = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|error| io_error(&error))?;
            let kind = entry.file_type().map_or(EntryKind::Other, EntryKind::of);
            out.push(Dirent {
                name: entry.file_name().to_string_lossy().into_owned(),
                kind,
            });
        }
        Ok(out)
    }

    /// # Errors
    /// `outside_root`, `io_error`.
    pub fn mkdir(&self, rel: &str) -> ToolResult<()> {
        let abs = self.path(rel, true)?;
        fs::create_dir_all(abs).map_err(|error| io_error(&error))
    }

    /// # Errors
    /// `outside_root`, `not_found`, `io_error`.
    pub fn rename(&self, from: &str, to: &str) -> ToolResult<()> {
        let from = self.path(from, false)?;
        let to = self.path(to, false)?;
        fs::rename(from, to).map_err(|error| io_error(&error))
    }

    /// # Errors
    /// `outside_root`, `not_found`, `io_error` (`ENOTEMPTY` without `recursive`).
    pub fn remove(&self, rel: &str, recursive: bool) -> ToolResult<()> {
        let abs = self.path(rel, false)?;
        let metadata = fs::symlink_metadata(&abs).map_err(|error| io_error(&error))?;
        let result = if metadata.is_dir() {
            if recursive {
                fs::remove_dir_all(&abs)
            } else {
                fs::remove_dir(&abs)
            }
        } else {
            fs::remove_file(&abs)
        };
        result.map_err(|error| io_error(&error))
    }

    /// A symlink's target resolves inside the root.
    #[must_use]
    pub fn link_inside(&self, rel: &str) -> bool {
        self.path(rel, true).is_ok()
    }

    /// Absolute path of a confined directory (for spawning processes in it).
    ///
    /// # Errors
    /// `outside_root`, `not_a_directory`.
    pub fn directory(&self, rel: &str) -> ToolResult<PathBuf> {
        self.path(rel, true)
    }

    /// A path a runner printed → root-relative (None when outside).
    #[must_use]
    pub fn relativize(&self, printed: &str, cwd: &str) -> Option<String> {
        let cleaned = printed.strip_prefix("file://").unwrap_or(printed);
        let candidate = Path::new(cleaned);
        let abs = if candidate.is_absolute() {
            candidate.to_path_buf()
        } else {
            let mut base = self.root.clone();
            if cwd != "." {
                base.push(cwd);
            }
            base.join(candidate)
        };
        let mut normalized = PathBuf::new();
        for component in abs.components() {
            match component {
                Component::ParentDir => {
                    normalized.pop();
                }
                Component::CurDir => {}
                other => normalized.push(other.as_os_str()),
            }
        }
        let relative = normalized.strip_prefix(&self.root).ok()?;
        if relative.as_os_str().is_empty() {
            return None;
        }
        let parts: Vec<String> = relative
            .components()
            .map(|component| component.as_os_str().to_string_lossy().into_owned())
            .collect();
        Some(parts.join("/"))
    }
}

/// `\\?\C:\x` → `C:\x` (canonicalize's verbatim prefix on Windows; paths the user sees and compares never have it).
fn strip_verbatim(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    struct Temp(PathBuf);

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture() -> (Temp, RootFs) {
        let base = std::env::temp_dir().join(format!(
            "rootfs-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("project/src")).unwrap();
        fs::create_dir_all(base.join("outside")).unwrap();
        fs::write(base.join("outside/secret.txt"), "top secret\n").unwrap();
        fs::write(base.join("project/src/a.ts"), "a\n").unwrap();
        std::os::unix::fs::symlink("src/a.ts", base.join("project/in.txt")).unwrap();
        std::os::unix::fs::symlink(base.join("outside/secret.txt"), base.join("project/out.txt")).unwrap();
        std::os::unix::fs::symlink(base.join("outside"), base.join("project/out-dir")).unwrap();
        std::os::unix::fs::symlink(base.join("outside/new.txt"), base.join("project/dangling.txt")).unwrap();
        let root = RootFs::new(&base.join("project")).unwrap();
        (Temp(base), root)
    }

    fn code<T>(result: ToolResult<T>) -> Option<&'static str> {
        result.err().map(|error| error.code.as_str())
    }

    #[test]
    fn follows_links_inside_and_refuses_links_out() {
        let (base, root) = fixture();
        assert_eq!(root.read_file("in.txt").unwrap(), b"a\n");
        assert_eq!(code(root.read_file("out.txt")), Some("outside_root"));
        assert_eq!(code(root.read_file("out-dir/secret.txt")), Some("outside_root"));
        assert_eq!(
            code(root.write_file("out-dir/new.txt", b"x", true)),
            Some("outside_root")
        );
        assert_eq!(code(root.write_file("dangling.txt", b"x", true)), Some("outside_root"));
        assert!(!base.0.join("outside/new.txt").exists());
        assert_eq!(root.lstat("out.txt").unwrap().unwrap().kind, EntryKind::Symlink);
        assert!(!root.link_inside("out.txt"));
        assert!(root.link_inside("in.txt"));
        assert_eq!(root.stat("src/a.ts/x").unwrap(), None);
        assert_eq!(root.relativize("src/a.ts", "."), Some("src/a.ts".into()));
        assert_eq!(root.relativize("/etc/passwd", "."), None);
    }
}
