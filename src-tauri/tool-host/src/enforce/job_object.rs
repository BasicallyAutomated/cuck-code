//! A Windows Job Object for one job (ledger A3.9): a memory limit for the whole job (every process in it together),
//! a hard CPU rate cap, an active-process limit, and `KILL_ON_JOB_CLOSE`, so dropping the object (or the host dying)
//! takes the whole tree down. `kill` terminates every process in it at once.
//!
//! A process is assigned right after it starts; its children are created inside the job from then on. (A child the
//! command started in the first instant, before the assignment, would escape: the commands the host runs are
//! `cmd.exe /c`, which starts its work after it has been assigned in practice, and the test checks the tree it built.)
#![allow(unsafe_code)]

use std::io;
use std::os::windows::io::AsRawHandle;
use std::process::Child;

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_CPU_RATE_CONTROL_ENABLE,
    JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP, JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_JOB_MEMORY,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_CPU_RATE_CONTROL_INFORMATION,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicAccountingInformation, JobObjectCpuRateControlInformation,
    JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject, TerminateJobObject,
};

use super::{JobLimits, cpu_rate};

/// One job's Job Object. Dropping it kills everything still in it.
pub struct JobObject {
    handle: HANDLE,
}

// The handle is a kernel object usable from any thread.
unsafe impl Send for JobObject {}
unsafe impl Sync for JobObject {}

fn size_of<T>() -> u32 {
    std::mem::size_of::<T>() as u32
}

impl JobObject {
    /// Creates an anonymous Job Object with `limits`.
    ///
    /// # Errors
    /// The OS error when the object cannot be created or its limits set.
    pub fn create(limits: &JobLimits) -> io::Result<Self> {
        // SAFETY: both arguments may be null (default security, no name); the result is checked.
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = Self { handle };
        let mut extended = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        extended.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_JOB_MEMORY | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        extended.JobMemoryLimit = usize::try_from(limits.memory_bytes).unwrap_or(usize::MAX);
        if let Some(processes) = limits.processes {
            extended.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
            extended.BasicLimitInformation.ActiveProcessLimit = processes.max(1);
        }
        // SAFETY: the pointer and size describe `extended`, which outlives the call.
        let ok = unsafe {
            SetInformationJobObject(
                job.handle,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&extended).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>(),
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        let logical = std::thread::available_parallelism().map_or(1, std::num::NonZero::get);
        let mut rate = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION {
            ControlFlags: JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
            ..Default::default()
        };
        rate.Anonymous.CpuRate = cpu_rate(limits.cores, logical);
        // SAFETY: as above, for `rate`.
        let ok = unsafe {
            SetInformationJobObject(
                job.handle,
                JobObjectCpuRateControlInformation,
                std::ptr::from_ref(&rate).cast(),
                size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>(),
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }

    /// Puts a started process (and so everything it starts from now on) in the job.
    ///
    /// # Errors
    /// The OS error when the process cannot be assigned (it already exited, or access was refused).
    pub fn assign(&self, child: &Child) -> io::Result<()> {
        let process = child.as_raw_handle() as HANDLE;
        // SAFETY: both handles are valid for the duration of the call.
        let ok = unsafe { AssignProcessToJobObject(self.handle, process) };
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }

    /// How many processes are in the job right now.
    ///
    /// # Errors
    /// The OS error when the job cannot be queried.
    pub fn active_processes(&self) -> io::Result<u32> {
        let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        // SAFETY: the pointer and size describe `info`; the returned length is optional.
        let ok = unsafe {
            QueryInformationJobObject(
                self.handle,
                JobObjectBasicAccountingInformation,
                std::ptr::from_mut(&mut info).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(info.ActiveProcesses)
        }
    }

    /// Kills every process in the job at once (the whole tree).
    ///
    /// # Errors
    /// The OS error when the job cannot be terminated.
    pub fn kill(&self) -> io::Result<()> {
        // SAFETY: the handle is valid; 1 is the exit code every process gets.
        let ok = unsafe { TerminateJobObject(self.handle, 1) };
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }
}

impl Drop for JobObject {
    fn drop(&mut self) {
        // SAFETY: the handle is ours and closed once; KILL_ON_JOB_CLOSE ends what is left in the job.
        unsafe {
            CloseHandle(self.handle);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    fn limits(memory_bytes: u64) -> JobLimits {
        JobLimits {
            memory_bytes,
            cores: 1.0,
            processes: Some(16),
        }
    }

    fn wait_for(mut done: impl FnMut() -> bool, within: Duration) -> bool {
        let start = Instant::now();
        while start.elapsed() < within {
            if done() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        done()
    }

    /// Only the test's own children: `cmd /c` that starts a second long `ping` in the background, then pings itself.
    fn tree() -> Child {
        Command::new("cmd.exe")
            .args([
                "/d",
                "/c",
                "start /b ping -n 60 127.0.0.1 >nul & ping -n 60 127.0.0.1 >nul",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("cmd.exe starts")
    }

    #[test]
    fn kill_takes_the_whole_tree() {
        let job = JobObject::create(&limits(512 * 1024 * 1024)).expect("job object");
        let mut child = tree();
        job.assign(&child).expect("assigned");
        assert!(
            wait_for(|| job.active_processes().unwrap_or(0) >= 3, Duration::from_secs(10)),
            "the tree started"
        );
        job.kill().expect("killed");
        assert!(
            wait_for(|| job.active_processes().unwrap_or(1) == 0, Duration::from_secs(10)),
            "nothing is left"
        );
        assert!(child.wait().is_ok());
    }

    #[test]
    fn negative_control_without_the_job_the_background_child_survives_its_parent() {
        // Killing only the parent (what a plain Child::kill does) leaves the `start /b` ping running: the reason a Job
        // Object is needed at all. Its unique count (47 echo requests, about 46 s) runs out by itself.
        let mut child = Command::new("cmd.exe")
            .args([
                "/d",
                "/c",
                "start /b ping -n 47 127.0.0.1 >nul & ping -n 47 127.0.0.1 >nul",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("cmd.exe starts");
        std::thread::sleep(Duration::from_secs(2));
        child.kill().expect("parent killed");
        let _ = child.wait();
        let listed = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq PING.EXE", "/NH"])
            .output()
            .expect("tasklist");
        let survivors = String::from_utf8_lossy(&listed.stdout).matches("PING.EXE").count();
        assert!(survivors >= 1, "the orphan outlived its parent");
    }

    /// PowerShell allocating 1 GiB in one array, then exiting 0 (any error stops it with a failure: without
    /// `Stop`, a failed allocation is a non-terminating error and the script would still `exit 0`).
    fn allocate_one_gib() -> Command {
        let mut command = Command::new("powershell.exe");
        command
            .args([
                "-NoProfile",
                "-Command",
                "$ErrorActionPreference = 'Stop'; $b = New-Object byte[] (1GB); $b[0] = 1; $b[1GB - 1] = 1; exit 0",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        command
    }

    #[test]
    fn the_job_memory_limit_refuses_an_allocation_past_it() {
        // 400 MiB for the whole job (PowerShell itself starts well under it); the 1 GiB array fails inside it.
        let job = JobObject::create(&limits(400 * 1024 * 1024)).expect("job object");
        let mut child = allocate_one_gib().spawn().expect("powershell starts");
        job.assign(&child).expect("assigned");
        let capped = child.wait().expect("waited");
        assert!(!capped.success(), "the allocation past the job's limit must fail");
        // Negative control: the same command outside any job of ours allocates its 1 GiB and exits 0.
        let free = allocate_one_gib().status().expect("powershell runs");
        assert!(free.success(), "without the job the same allocation succeeds");
    }
}
