//! `sys.stats` (protocol 1.1): what the machine is doing now, the numbers the fleet board shows. Mirrors
//! `packages/tool-host/src/node/stats.ts`: /proc on Linux (parsed by pure functions, unit-tested), `sysctl`, `vm_stat`
//! and `ps` on macOS, one PowerShell CIM query on Windows, and `statvfs` for the disk the project root is on.
//!
//! CPU usage is the busy share of all cores over a short window around the call (about 100 ms on Linux), so one call
//! costs about that long; a platform that cannot measure it answers null.

use std::path::Path;
#[cfg(any(target_os = "macos", windows))]
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

use crate::cancel::Cancel;

/// Time between the two CPU counter reads.
pub const CPU_WINDOW: Duration = Duration::from_millis(100);

/// The aggregate `cpu` line of /proc/stat: busy and total jiffies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CpuCounters {
    pub busy: u64,
    pub total: u64,
}

#[must_use]
pub fn parse_proc_stat(text: &str) -> Option<CpuCounters> {
    let line = text.lines().find(|line| line.starts_with("cpu "))?;
    let fields: Vec<u64> = line
        .split_whitespace()
        .skip(1)
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    if fields.len() < 4 {
        return None;
    }
    let idle = fields[3] + fields.get(4).copied().unwrap_or(0);
    let total: u64 = fields.iter().take(8).sum();
    Some(CpuCounters {
        busy: total.saturating_sub(idle),
        total,
    })
}

/// Busy share between two reads, 0 to 100, one decimal.
#[must_use]
pub fn usage_percent(before: CpuCounters, after: CpuCounters) -> Option<f64> {
    let total = after.total.checked_sub(before.total).filter(|total| *total > 0)?;
    let busy = after.busy.saturating_sub(before.busy);
    let percent = (busy as f64 / total as f64 * 100.0).clamp(0.0, 100.0);
    Some((percent * 10.0).round() / 10.0)
}

/// `MemTotal` and `MemAvailable` (else `MemFree`) of `/proc/meminfo`, in bytes; available never exceeds total.
#[must_use]
pub fn parse_meminfo(text: &str) -> Option<(u64, u64)> {
    let kib = |name: &str| -> Option<u64> {
        text.lines().find_map(|line| {
            let rest = line.strip_prefix(name)?.strip_prefix(':')?;
            rest.split_whitespace()
                .next()?
                .parse::<u64>()
                .ok()
                .map(|value| value * 1024)
        })
    };
    let total = kib("MemTotal")?;
    let available = kib("MemAvailable").or_else(|| kib("MemFree"))?;
    Some((total, available.min(total)))
}

// Only the Linux and macOS hosts read a load average; Windows has none (`-D dead-code` there).
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn parse_loadavg(text: &str) -> Option<[f64; 3]> {
    let mut parts = text.split_whitespace().take(3).map(str::parse::<f64>);
    Some([parts.next()?.ok()?, parts.next()?.ok()?, parts.next()?.ok()?])
}

struct Machine {
    platform: &'static str,
    usage: Option<f64>,
    load: Option<[f64; 3]>,
    total: u64,
    available: u64,
    uptime: f64,
}

#[cfg(target_os = "linux")]
fn machine(cancel: &Cancel) -> Option<Machine> {
    use std::fs::read_to_string;
    let before = parse_proc_stat(&read_to_string("/proc/stat").ok()?);
    if cancel.wait(CPU_WINDOW).is_some() {
        return None;
    }
    let after = parse_proc_stat(&read_to_string("/proc/stat").ok()?);
    let (total, available) = parse_meminfo(&read_to_string("/proc/meminfo").ok()?)?;
    Some(Machine {
        platform: "linux",
        usage: before
            .zip(after)
            .and_then(|(before, after)| usage_percent(before, after)),
        load: read_to_string("/proc/loadavg")
            .ok()
            .and_then(|text| parse_loadavg(&text)),
        total,
        available,
        uptime: read_to_string("/proc/uptime")
            .ok()?
            .split_whitespace()
            .next()?
            .parse()
            .ok()?,
    })
}

#[cfg(target_os = "macos")]
fn machine(cancel: &Cancel) -> Option<Machine> {
    let run = |program: &str, args: &[&str]| -> Option<String> {
        let output = Command::new(program).args(args).output().ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
    };
    if cancel.is_aborted() {
        return None;
    }
    let total: u64 = run("sysctl", &["-n", "hw.memsize"])?.trim().parse().ok()?;
    let vm = run("vm_stat", &[])?;
    let page: u64 = vm
        .lines()
        .next()
        .and_then(|line| line.split("page size of ").nth(1))
        .and_then(|rest| rest.split_whitespace().next())
        .and_then(|digits| digits.parse().ok())
        .unwrap_or(4096);
    let pages = |label: &str| -> u64 {
        vm.lines()
            .find_map(|line| {
                line.strip_prefix(label)?
                    .trim()
                    .trim_end_matches('.')
                    .parse::<u64>()
                    .ok()
            })
            .unwrap_or(0)
    };
    let available = ((pages("Pages free:") + pages("Pages inactive:") + pages("Pages speculative:")) * page).min(total);
    // `{ 1.20 1.30 1.40 }`
    let load =
        run("sysctl", &["-n", "vm.loadavg"]).and_then(|text| parse_loadavg(text.trim().trim_start_matches('{').trim()));
    // `{ sec = 1700000000, usec = 0 } ...`
    let boot: u64 = run("sysctl", &["-n", "kern.boottime"])?
        .split("sec = ")
        .nth(1)?
        .split(',')
        .next()?
        .trim()
        .parse()
        .ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    let cores = std::thread::available_parallelism().map_or(1, usize::from) as f64;
    let usage = run("ps", &["-A", "-o", "%cpu="]).map(|text| {
        let sum: f64 = text.lines().filter_map(|line| line.trim().parse::<f64>().ok()).sum();
        ((sum / cores).clamp(0.0, 100.0) * 10.0).round() / 10.0
    });
    Some(Machine {
        platform: "macos",
        usage,
        load,
        total,
        available,
        uptime: now.saturating_sub(boot) as f64,
    })
}

#[cfg(windows)]
fn machine(cancel: &Cancel) -> Option<Machine> {
    if cancel.is_aborted() {
        return None;
    }
    let script = "$o = Get-CimInstance Win32_OperatingSystem; \
        $c = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average; \
        [pscustomobject]@{ total = [uint64]$o.TotalVisibleMemorySize * 1024; free = [uint64]$o.FreePhysicalMemory * 1024; \
        up = [int64]((Get-Date) - $o.LastBootUpTime).TotalSeconds; cpu = $c } | ConvertTo-Json -Compress";
    let output = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let value: Value = serde_json::from_slice(&output.stdout).ok()?;
    let total = value["total"].as_u64()?;
    Some(Machine {
        platform: "windows",
        usage: value["cpu"].as_f64().map(|percent| percent.clamp(0.0, 100.0)),
        load: None,
        total,
        available: value["free"].as_u64()?.min(total),
        uptime: value["up"].as_f64()?,
    })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn machine(_cancel: &Cancel) -> Option<Machine> {
    None
}

/// Total and free bytes of the disk `root` is on.
#[cfg(unix)]
fn disk(root: &Path) -> Option<(u64, u64)> {
    let stat = nix::sys::statvfs::statvfs(root).ok()?;
    let block = stat.fragment_size() as u64;
    let total = stat.blocks() as u64 * block;
    Some((total, (stat.blocks_available() as u64 * block).min(total)))
}

#[cfg(windows)]
fn disk(root: &Path) -> Option<(u64, u64)> {
    let drive = root
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .chars()
        .next()
        .filter(char::is_ascii_alphabetic)?;
    let script = format!(
        "$d = Get-PSDrive -Name '{drive}'; [pscustomobject]@{{ used = [uint64]$d.Used; free = [uint64]$d.Free }} | ConvertTo-Json -Compress"
    );
    let output = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .ok()?;
    let value: Value = serde_json::from_slice(&output.stdout).ok()?;
    let free = value["free"].as_u64()?;
    Some((value["used"].as_u64()? + free, free))
}

#[cfg(not(any(unix, windows)))]
fn disk(_root: &Path) -> Option<(u64, u64)> {
    None
}

/// The tool's output, or `None` when the call was cancelled or the platform cannot answer at all.
#[must_use]
pub fn read(root: &Path, cancel: &Cancel) -> Option<Value> {
    let machine = machine(cancel)?;
    let disk = disk(root).map(|(total, free)| json!({ "totalBytes": total, "freeBytes": free }));
    Some(json!({
        "platform": machine.platform,
        "cpu": {
            "cores": std::thread::available_parallelism().map_or(1, usize::from),
            "usagePercent": machine.usage,
            "load1": machine.load.map(|load| load[0]),
            "load5": machine.load.map(|load| load[1]),
            "load15": machine.load.map(|load| load[2]),
        },
        "memory": { "totalBytes": machine.total, "availableBytes": machine.available },
        "disk": disk,
        "uptimeSeconds": machine.uptime,
        "sampledAt": SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |duration| duration.as_millis() as u64),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_aggregate_cpu_line() {
        let counters = parse_proc_stat("cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3 4\n").unwrap();
        assert_eq!(counters, CpuCounters { busy: 150, total: 1000 });
        assert_eq!(parse_proc_stat("intr 1 2 3"), None);
    }

    #[test]
    fn usage_is_the_busy_share_between_two_reads() {
        let before = CpuCounters { busy: 100, total: 1000 };
        let after = CpuCounters { busy: 150, total: 1100 };
        assert_eq!(usage_percent(before, after), Some(50.0));
        assert_eq!(usage_percent(after, after), None);
    }

    #[test]
    fn meminfo_uses_available_and_never_exceeds_total() {
        let text = "MemTotal:       16000 kB\nMemFree:         1000 kB\nMemAvailable:    9000 kB\n";
        assert_eq!(parse_meminfo(text), Some((16_000 * 1024, 9_000 * 1024)));
        assert_eq!(
            parse_meminfo("MemTotal: 10 kB\nMemFree: 99 kB\n"),
            Some((10 * 1024, 10 * 1024))
        );
        assert_eq!(parse_meminfo("nothing"), None);
    }

    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    #[test]
    fn this_machine_answers_within_bounds() {
        let value = read(Path::new("."), &Cancel::new()).expect("stats");
        let total = value["memory"]["totalBytes"].as_u64().unwrap();
        assert!(total > 0 && value["memory"]["availableBytes"].as_u64().unwrap() <= total);
        assert!(value["cpu"]["cores"].as_u64().unwrap() >= 1);
        assert!(value["uptimeSeconds"].as_f64().unwrap() > 0.0);
    }
}
