//! Enforcement on the Rust host (DESIGN.md § Resource reservations › Enforcement, "Direct on Windows"; ledger A3.9):
//! on Windows each job runs in its own Job Object with a memory limit for the whole job, a hard CPU rate cap and a
//! process count, and is killed as a whole tree (`TerminateJobObject`, and `KILL_ON_JOB_CLOSE` when the handle is
//! dropped). Linux and macOS direct jobs are the Node host's (`packages/tool-host/src/node/enforce`).
//!
//! The pure half (the CPU rate a request becomes, the report) is tested everywhere; the Job Object itself only on the
//! windows shard, where the test spawns nothing but its own children.

#[cfg(windows)]
mod job_object;
#[cfg(windows)]
pub use job_object::JobObject;

use crate::protocol::{EnforcementLevel, EnforcementReport};

/// What one job may use.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct JobLimits {
    pub memory_bytes: u64,
    /// Cores (1.5 = 150% of one core).
    pub cores: f64,
    /// Processes at once; `None` = not capped.
    pub processes: Option<u32>,
}

/// The Job Object CPU rate for `cores` on a machine with `logical` processors: hundredths of a percent of the
/// whole machine, 1..=10000 (Windows refuses 0).
#[must_use]
pub fn cpu_rate(cores: f64, logical: usize) -> u32 {
    let logical = logical.max(1) as f64;
    let share = (cores / logical).clamp(0.0, 1.0);
    ((share * 10_000.0).round() as u32).clamp(1, 10_000)
}

/// The limits a worker's `session.open` carries (protocol 1.2 `limits`, the lease's request; A3.9): `Ok(None)`
/// without any, `Err` when they are malformed, so the worker refuses the session rather than run it uncapped. The
/// same rule as the Node worker's `sessionLimits`: only `memoryBytes` (a positive whole number of bytes, at most
/// 2^53 - 1), `cores` (positive and finite) and `pids` (optional, a positive whole number).
///
/// # Errors
/// A message naming what is wrong.
pub fn session_limits(value: Option<&serde_json::Value>) -> Result<Option<JobLimits>, String> {
    const MAX_SAFE: u64 = (1 << 53) - 1;
    let Some(value) = value.filter(|value| !value.is_null()) else {
        return Ok(None);
    };
    let record = value.as_object().ok_or("the session's limits are not an object")?;
    if record
        .keys()
        .any(|key| !matches!(key.as_str(), "memoryBytes" | "cores" | "pids"))
    {
        return Err("the session's limits carry an unknown field".to_owned());
    }
    let memory_bytes = record
        .get("memoryBytes")
        .and_then(serde_json::Value::as_u64)
        .filter(|bytes| (1..=MAX_SAFE).contains(bytes))
        .ok_or("the session's memoryBytes is not a positive whole number")?;
    let cores = record
        .get("cores")
        .and_then(serde_json::Value::as_f64)
        .filter(|cores| cores.is_finite() && *cores > 0.0)
        .ok_or("the session's cores is not a positive number")?;
    let processes = match record.get("pids") {
        None => None,
        Some(pids) => Some(
            pids.as_u64()
                .filter(|pids| *pids >= 1)
                .and_then(|pids| u32::try_from(pids).ok())
                .ok_or("the session's pids is not a positive whole number")?,
        ),
    };
    Ok(Some(JobLimits {
        memory_bytes,
        cores,
        processes,
    }))
}

/// How firmly this host can hold a job: hard on Windows (the Job Object), none elsewhere for the Rust host.
#[must_use]
pub fn report(gpu: bool) -> EnforcementReport {
    let gpu = if gpu {
        EnforcementLevel::Weak
    } else {
        EnforcementLevel::None
    };
    if cfg!(windows) {
        EnforcementReport {
            memory: EnforcementLevel::Hard,
            cpu: EnforcementLevel::Hard,
            pids: EnforcementLevel::Hard,
            gpu,
        }
    } else {
        EnforcementReport {
            memory: EnforcementLevel::None,
            cpu: EnforcementLevel::None,
            pids: EnforcementLevel::None,
            gpu,
        }
    }
}

/// Whether `program` is a file in one of `path`'s folders (a `PATH` value, split the platform's way).
#[must_use]
pub fn on_path(program: &str, path: Option<&std::ffi::OsStr>) -> bool {
    path.is_some_and(|path| std::env::split_paths(path).any(|dir| dir.join(program).is_file()))
}

/// This host's report (what `hello` and `sys.stats` announce): GPU admission (`weak`) when `nvidia-smi` is on the
/// PATH, the same test as the Node host's probe (`packages/tool-host/src/node/enforce/probe.ts`).
#[must_use]
pub fn this_host() -> EnforcementReport {
    let program = if cfg!(windows) { "nvidia-smi.exe" } else { "nvidia-smi" };
    report(on_path(program, std::env::var_os("PATH").as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hello_and_sys_stats_announce_this_host_s_report() {
        use crate::host::{CallContext, HostConfig, ToolHost};
        let dir = std::env::temp_dir().join(format!("enforce-hello-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut config = HostConfig::new(std::fs::canonicalize(&dir).unwrap());
        config.pty = false;
        let host = ToolHost::new(config).unwrap();
        let expected = this_host();
        // Hard on Windows (each job in its own Job Object), none elsewhere: never left out.
        assert_eq!(host.hello().enforcement, Some(expected));
        if cfg!(windows) {
            assert_eq!(expected.memory, EnforcementLevel::Hard);
        }
        let context = CallContext {
            cancel: None,
            on_event: None,
            grant: false,
        };
        let stats = host
            .call("s", "sys.stats", Some(&serde_json::json!({})), None, &context)
            .unwrap();
        assert_eq!(stats["enforcement"], serde_json::to_value(expected).unwrap());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_program_is_found_only_in_a_path_folder() {
        let dir = std::env::temp_dir().join(format!("enforce-path-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("probe-me"), "").unwrap();
        let path = std::env::join_paths([dir.clone()]).unwrap();
        assert!(on_path("probe-me", Some(&path)));
        assert!(!on_path("not-there", Some(&path)));
        assert!(!on_path("probe-me", None));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_session_s_limits_are_read_and_malformed_ones_refused() {
        use serde_json::json;
        assert_eq!(session_limits(None), Ok(None));
        assert_eq!(session_limits(Some(&json!(null))), Ok(None));
        assert_eq!(
            session_limits(Some(&json!({ "memoryBytes": 536_870_912, "cores": 1.5, "pids": 64 }))),
            Ok(Some(JobLimits {
                memory_bytes: 536_870_912,
                cores: 1.5,
                processes: Some(64),
            }))
        );
        assert_eq!(
            session_limits(Some(&json!({ "memoryBytes": 1024, "cores": 2 }))),
            Ok(Some(JobLimits {
                memory_bytes: 1024,
                cores: 2.0,
                processes: None,
            }))
        );
        for bad in [
            json!("8G"),
            json!([1, 2]),
            json!({ "memoryBytes": 0, "cores": 1 }),
            json!({ "memoryBytes": -5, "cores": 1 }),
            json!({ "memoryBytes": 1.5, "cores": 1 }),
            json!({ "memoryBytes": 9_007_199_254_740_992_u64, "cores": 1 }),
            json!({ "memoryBytes": 1024, "cores": 0 }),
            json!({ "memoryBytes": 1024 }),
            json!({ "cores": 1 }),
            json!({ "memoryBytes": 1024, "cores": 1, "pids": 0 }),
            json!({ "memoryBytes": 1024, "cores": 1, "pids": 2.5 }),
            json!({ "memoryBytes": 1024, "cores": 1, "swap": true }),
        ] {
            assert!(session_limits(Some(&bad)).is_err(), "{bad} must be refused");
        }
    }

    #[test]
    fn a_request_becomes_a_cpu_rate_in_hundredths_of_a_percent() {
        assert_eq!(cpu_rate(1.0, 4), 2500);
        assert_eq!(cpu_rate(1.5, 16), 938);
        assert_eq!(cpu_rate(64.0, 8), 10_000);
        assert_eq!(cpu_rate(0.0, 8), 1);
        assert_eq!(cpu_rate(1.0, 0), 10_000);
    }

    #[test]
    fn the_report_is_hard_on_windows_and_none_elsewhere() {
        let r = report(false);
        if cfg!(windows) {
            assert_eq!(r.memory, EnforcementLevel::Hard);
            assert_eq!(r.cpu, EnforcementLevel::Hard);
        } else {
            assert_eq!(r.memory, EnforcementLevel::None);
        }
        assert_eq!(r.gpu, EnforcementLevel::None);
        assert_eq!(report(true).gpu, EnforcementLevel::Weak);
    }
}
