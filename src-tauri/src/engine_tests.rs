//! The engine launcher's tests, on every platform (Linux, macOS, Windows). The fake engine is THIS test binary,
//! re-run with a filter that selects only `fake_engine_entry`: it reads what to do from a `fake-engine.mode` file in
//! its working folder (the launcher sets the folder, and the environment carries the launcher's variables), so no
//! shell, no Node and no /proc are needed. "Is the engine still running?" is answered by a loopback listener the
//! fake opens: once the process is gone, connecting is refused, which every OS reports the same way.

use super::*;
use std::io::Write as _;
use std::net::{TcpListener, TcpStream};

const MODE_FILE: &str = "fake-engine.mode";

/// The fake engine. A no-op in a normal test run (no mode file in the working folder, no launch token).
#[test]
fn fake_engine_entry() {
    let Ok(mode) = std::fs::read_to_string(MODE_FILE) else {
        return;
    };
    if std::env::var("LOCAL_TOKEN").is_err() {
        return;
    }
    let say = |line: &str| {
        let mut out = std::io::stdout();
        let _ = writeln!(out, "{line}");
        let _ = out.flush();
    };
    match mode.trim() {
        "life" => {
            let env_ok = std::env::var("HOST").as_deref() == Ok("127.0.0.1")
                && std::env::var("PORT").as_deref() == Ok("0")
                && std::env::var("LOCAL_TOKEN").is_ok_and(|token| token.len() == 64);
            if !env_ok {
                std::process::exit(3);
            }
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            std::fs::write("alive-port", port.to_string()).unwrap();
            say("noise line");
            say(&format!("engine-press key={}", "c3".repeat(32)));
            say("engine-ready port=40001");
            for stream in listener.incoming() {
                drop(stream);
            }
        }
        "crash" => {
            if std::path::Path::new("ran-once").exists() {
                say("engine-ready port=40002");
                thread::sleep(Duration::from_secs(300));
            }
            std::fs::write("ran-once", "").unwrap();
            say("engine-ready port=40001");
            thread::sleep(Duration::from_secs(1));
            std::process::exit(1);
        }
        // A launcher that found the app folder held (L.10, server/main.ts): it names the holder's engine and token,
        // then lives as long as that engine does.
        "attach" => {
            say(&format!("engine-attach port=40003 token={}", "ab".repeat(32)));
            thread::sleep(Duration::from_secs(300));
        }
        // The relay (src/remote.rs): its environment is the server's, not the engine's database; it says where it
        // listens and what it sees.
        "relay" => {
            let env_ok = std::env::var("REMOTE_URL").as_deref() == Ok("https://192.0.2.7:47800")
                && std::env::var("REMOTE_PIN").is_ok_and(|pin| pin.len() == 64)
                && std::env::var("REMOTE_SESSION_FILE").is_ok_and(|file| file.ends_with("server-session"))
                && std::env::var("DATABASE_URL").is_err()
                && std::env::var("CORS_ORIGINS").as_deref() == Ok(WEBVIEW_ORIGIN);
            if !env_ok {
                std::process::exit(3);
            }
            say("relay-state connecting");
            say("engine-ready port=40005");
            say("relay-state signed-out");
            thread::sleep(Duration::from_secs(300));
        }
        // A one-shot of src/remote.rs `run_one_shot`: its role is the last argument, the password its stdin.
        "one-shot" => {
            let role = std::env::args().next_back().unwrap_or_default();
            let mut input = String::new();
            let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut input);
            match role.as_str() {
                "sign-in" if input == "the password" => say("remote-sign-in ok"),
                "sign-in" => say("remote-sign-in error=wrong-password"),
                "probe" => say(&format!("remote-probe fingerprint={}", "AB".repeat(32))),
                _ => thread::sleep(Duration::from_secs(300)),
            }
        }
        _ => std::process::exit(1),
    }
    std::process::exit(0);
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("engine-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A launch spec that runs the fake engine in `mode`, in its own folder.
fn fake(mode: &str, dir: &std::path::Path) -> LaunchSpec {
    std::fs::write(dir.join(MODE_FILE), mode).unwrap();
    let args = [
        "--exact",
        "engine::tests::fake_engine_entry",
        "--nocapture",
        "--test-threads=1",
        "--quiet",
    ];
    LaunchSpec {
        program: std::env::current_exe().unwrap(),
        args: args.iter().map(PathBuf::from).collect(),
        cwd: dir.to_path_buf(),
        data_dir: dir.join("data"),
        app_name: product_name(),
        remote: None,
    }
}

/// The product name the app is built with (tauri.conf.json `productName`, which `pnpm brand:sync` writes from
/// brand/brand.config.ts `app.name`): what Tauri's `package_info().name` answers, and so what `resolve_spec` passes.
fn product_name() -> String {
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    conf["productName"].as_str().unwrap().to_owned()
}

fn alive(port: u16) -> bool {
    TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(500)).is_ok()
}

#[test]
fn ready_line_parses_and_refuses_the_rest() {
    assert_eq!(parse_ready("engine-ready port=41234"), Some(41234));
    assert_eq!(parse_ready("  engine-ready port=7  \n"), Some(7));
    assert_eq!(parse_ready("engine-ready port=7\r"), Some(7));
    assert_eq!(parse_ready("engine-ready port=0"), None);
    assert_eq!(parse_ready("engine-ready port=abc"), None);
    assert_eq!(parse_ready("{\"msg\":\"engine-ready port=5\"}"), None);
}

#[test]
fn attach_line_parses_and_refuses_the_rest() {
    let token = "0f".repeat(32);
    assert_eq!(
        parse_attach(&format!("engine-attach port=41234 token={token}\r\n")),
        Some(EngineEndpoint {
            port: 41234,
            token: token.clone(),
            press: None,
        })
    );
    // Upper-case hex is the same token.
    assert_eq!(
        parse_attach(&format!("engine-attach port=7 token={}", token.to_uppercase())).map(|e| e.token),
        Some(token.clone())
    );
    assert_eq!(parse_attach(&format!("engine-attach port=0 token={token}")), None);
    assert_eq!(parse_attach("engine-attach port=7 token=short"), None);
    assert_eq!(
        parse_attach(&format!("engine-attach port=7 token={}", "zz".repeat(32))),
        None
    );
    assert_eq!(parse_attach("engine-attach port=7"), None);
    assert_eq!(
        parse_attach(&format!("engine-attach port=7 token={token} extra=1")),
        None
    );
    assert_eq!(
        parse_attach(&format!("{{\"msg\":\"engine-attach port=7 token={token}\"}}")),
        None
    );
    // A ready line is not an attach line, nor the other way round.
    assert_eq!(parse_attach("engine-ready port=7"), None);
    assert_eq!(parse_ready(&format!("engine-attach port=7 token={token}")), None);
}

#[test]
fn a_held_app_folder_hands_over_the_holders_engine_and_token() {
    let dir = scratch("attach");
    let engine = Engine::default();
    engine.start(fake("attach", &dir)).unwrap();
    let endpoint = engine.endpoint(Duration::from_secs(20)).unwrap();
    assert_eq!(endpoint.port, 40003);
    // The holder's token, not the one this launcher minted for an engine of its own.
    assert_eq!(endpoint.token, "ab".repeat(32));
    engine.stop();
}

#[test]
fn env_is_loopback_local_and_token_only_in_env() {
    let spec = fake("", &scratch("env"));
    let env = engine_env(&spec, "tok");
    let get = |key: &str| {
        env.iter()
            .find(|(name, _)| *name == key)
            .map(|(_, value)| value.clone())
    };
    // One mode since L.13: no `MODE` switch is passed.
    assert_eq!(get("MODE"), None);
    assert_eq!(get("HOST").as_deref(), Some("127.0.0.1"));
    assert_eq!(get("PORT").as_deref(), Some("0"));
    assert_eq!(get("LOCAL_TOKEN").as_deref(), Some("tok"));
    // No per-launch signing secret: the engine keeps its app secret in the vault (server/core/secrets/app-secret.ts).
    assert_eq!(get("SERVER_SECRET"), None);
    // Only the app's own webview may call it across origins.
    assert_eq!(get("CORS_ORIGINS").as_deref(), Some(WEBVIEW_ORIGIN));
    assert!(!WEBVIEW_ORIGIN.contains(',') && WEBVIEW_ORIGIN.ends_with("localhost"));
    assert!(get("DATABASE_URL").unwrap().starts_with("sqlite:"));
    // Uploads go to the data folder, never a path relative to the engine's working directory (shakeout item 3).
    assert_eq!(
        get("STORAGE_LOCAL_DIR").as_deref(),
        Some(spec.data_dir.join("storage").display().to_string().as_str())
    );
    assert!(spec.args.iter().all(|arg| !arg.to_string_lossy().contains("tok")));
}

#[test]
fn the_engine_is_named_after_the_brand_so_its_keychain_entry_is() {
    let spec = fake("", &scratch("app-name"));
    let env = engine_env(&spec, "tok");
    let app_name = env
        .iter()
        .find(|(name, _)| *name == "APP_NAME")
        .map(|(_, value)| value.clone());
    // The brand's name, never left unset: unset, the engine called itself "App" and kept the app secret under the
    // keychain service "app" (server/core/secrets/app-secret.ts `keychainService`, LEGACY_KEYCHAIN_SERVICE).
    assert_eq!(app_name.as_deref(), Some(product_name().as_str()));
    let service: String = product_name()
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    assert_ne!(service, "", "the brand gives the keychain service a name");
    assert_ne!(service, "app", "the brand's keychain service is not the old literal");
}

#[test]
fn the_lan_page_gets_the_bundled_web_build_when_there_is_one() {
    let resources = scratch("web-root");
    let engine = resources.join("engine");
    std::fs::create_dir_all(&engine).unwrap();
    std::fs::write(engine.join("boot.ts"), "").unwrap();
    let spec = LaunchSpec {
        program: PathBuf::from("node"),
        args: vec![engine.join("boot.ts")],
        cwd: engine.clone(),
        data_dir: resources.join("data"),
        app_name: product_name(),
        remote: None,
    };
    let lan_root = |spec: &LaunchSpec| {
        engine_env(spec, "tok")
            .into_iter()
            .find(|(name, _)| *name == "LAN_WEB_ROOT")
            .map(|(_, value)| value)
    };
    // No web build in the bundle: nothing is passed (the page answers "not bundled").
    assert_eq!(lan_root(&spec), None);
    let web = resources.join(WEB_ROOT_DIR);
    std::fs::create_dir_all(&web).unwrap();
    assert_eq!(lan_root(&spec), None, "a folder without index.html is not a web build");
    std::fs::write(web.join("index.html"), "<!doctype html>").unwrap();
    assert_eq!(lan_root(&spec), Some(web.display().to_string()));
}

#[test]
fn the_lan_page_gets_the_persons_own_certificate_only_when_both_files_are_there() {
    let resources = scratch("lan-tls");
    let data = resources.join("data");
    let spec = LaunchSpec {
        program: PathBuf::from("node"),
        args: vec![resources.join("engine").join("boot.ts")],
        cwd: resources.clone(),
        data_dir: data.clone(),
        app_name: product_name(),
        remote: None,
    };
    let tls = |spec: &LaunchSpec| {
        let env = engine_env(spec, "tok");
        let get = |key: &str| {
            env.iter()
                .find(|(name, _)| *name == key)
                .map(|(_, value)| value.clone())
        };
        (get("LAN_TLS_CERT"), get("LAN_TLS_KEY"))
    };
    // Nothing in the app folder: neither is passed (the page serves the app's own pinned certificate).
    assert_eq!(tls(&spec), (None, None));
    assert_eq!(lan_tls_files(&spec), None);
    let dir = data.join(LAN_TLS_DIR);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("cert.pem"), "cert").unwrap();
    // A certificate without its key is not passed: the engine would refuse to start the page with half of it.
    assert_eq!(tls(&spec), (None, None), "a certificate alone is not a pair");
    // A folder named key.pem is not a key.
    std::fs::create_dir_all(dir.join("key.pem")).unwrap();
    assert_eq!(tls(&spec), (None, None), "a folder is not a key file");
    std::fs::remove_dir(dir.join("key.pem")).unwrap();
    std::fs::write(dir.join("key.pem"), "key").unwrap();
    assert_eq!(
        tls(&spec),
        (
            Some(dir.join("cert.pem").display().to_string()),
            Some(dir.join("key.pem").display().to_string())
        )
    );
    // The key alone is not a pair either.
    std::fs::remove_file(dir.join("cert.pem")).unwrap();
    assert_eq!(tls(&spec), (None, None), "a key alone is not a pair");
}

#[test]
fn verbatim_windows_paths_become_ordinary_ones_for_node() {
    assert_eq!(
        plain_path(PathBuf::from(r"\\?\C:\Users\a\AppData\Local\App\engine\boot.ts")),
        PathBuf::from(r"C:\Users\a\AppData\Local\App\engine\boot.ts")
    );
    assert_eq!(
        plain_path(PathBuf::from(r"\\?\UNC\server\share\engine\boot.ts")),
        PathBuf::from(r"\\server\share\engine\boot.ts")
    );
    for ordinary in [r"C:\Program Files\App\engine\boot.ts", "/usr/lib/App/engine/boot.ts"] {
        assert_eq!(plain_path(PathBuf::from(ordinary)), PathBuf::from(ordinary));
    }
}

#[test]
fn the_shipped_runtime_is_named_after_the_app_next_to_it() {
    let exe = std::env::temp_dir()
        .join("app-dir")
        .join(if cfg!(windows) { "some-app.exe" } else { "some-app" });
    let node = shipped_node(&exe).unwrap();
    assert_eq!(node.parent(), exe.parent());
    let expected = if cfg!(windows) {
        "some-app-node.exe"
    } else {
        "some-app-node"
    };
    assert_eq!(node.file_name().and_then(|name| name.to_str()), Some(expected));
    assert_eq!(SHIPPED_ENTRY, ["engine", "boot.ts"]);
}

#[test]
fn engine_gets_the_token_and_is_stopped_at_exit() {
    let dir = scratch("life");
    let engine = Engine::default();
    engine.start(fake("life", &dir)).unwrap();
    let endpoint = engine.endpoint(Duration::from_secs(20)).unwrap();
    assert_eq!(endpoint.port, 40001);
    assert_eq!(endpoint.token.len(), 64);
    // The window's press key, said once on the pipe before `engine-ready`.
    assert_eq!(endpoint.press.as_deref(), Some("c3".repeat(32).as_str()));
    let port: u16 = std::fs::read_to_string(dir.join("alive-port"))
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    assert!(alive(port), "the engine is not running");
    engine.stop();
    let deadline = Instant::now() + Duration::from_secs(10);
    while alive(port) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(50));
    }
    assert!(!alive(port), "the engine outlived the app");
}

#[test]
fn a_crashed_engine_comes_back_with_the_same_token() {
    let dir = scratch("crash");
    let engine = Engine::default();
    engine.start(fake("crash", &dir)).unwrap();
    let first = engine.endpoint(Duration::from_secs(20)).unwrap();
    assert_eq!(first.port, 40001);
    let deadline = Instant::now() + Duration::from_secs(20);
    let second = loop {
        if let Ok(endpoint) = engine.endpoint(Duration::from_millis(200))
            && endpoint.port == 40002
        {
            break endpoint;
        }
        assert!(Instant::now() < deadline, "the engine never came back");
    };
    assert_eq!(second.token, first.token);
    engine.stop();
}

#[test]
fn an_engine_that_never_reports_ready_is_unavailable_not_hung() {
    let dir = scratch("never");
    let engine = Engine::default();
    engine.start(fake("never", &dir)).unwrap();
    assert_eq!(
        engine.endpoint(Duration::from_millis(600)),
        Err(EngineError::Unavailable)
    );
    engine.stop();
}

#[test]
fn a_missing_program_is_refused_up_front() {
    let dir = scratch("missing");
    let mut spec = fake("never", &dir);
    spec.program = dir.join("no-such-node");
    assert_eq!(Engine::default().start(spec), Err(EngineError::Missing));
    let mut entry_gone = fake("never", &dir);
    entry_gone.args = vec![dir.join("engine").join("boot.ts")];
    assert_eq!(Engine::default().start(entry_gone), Err(EngineError::Missing));
}

fn relay_target(dir: &std::path::Path) -> RemoteTarget {
    RemoteTarget {
        args: fake("relay", dir).args,
        url: "https://192.0.2.7:47800".to_owned(),
        fingerprint: "cd".repeat(32),
        session_file: dir.join("data").join("server-session"),
    }
}

#[test]
fn the_relay_env_is_the_servers_and_never_the_engines_database() {
    let dir = scratch("relay-env");
    let env = relay_env(&relay_target(&dir), "tok");
    let get = |key: &str| {
        env.iter()
            .find(|(name, _)| *name == key)
            .map(|(_, value)| value.clone())
    };
    assert_eq!(get("HOST").as_deref(), Some("127.0.0.1"));
    assert_eq!(get("LOCAL_TOKEN").as_deref(), Some("tok"));
    assert_eq!(get("CORS_ORIGINS").as_deref(), Some(WEBVIEW_ORIGIN));
    assert_eq!(get(ENV_PARENT_PIPE).as_deref(), Some("1"));
    assert_eq!(get("REMOTE_URL").as_deref(), Some("https://192.0.2.7:47800"));
    assert_eq!(get("REMOTE_PIN"), Some("cd".repeat(32)));
    for absent in ["DATABASE_URL", "PROJECTS_ROOT", "SERVER_SECRET", "LAN_WEB_ROOT"] {
        assert_eq!(get(absent), None, "{absent}");
    }
}

#[test]
fn a_chosen_server_runs_the_relay_and_a_restart_goes_back_to_this_computer() {
    let dir = scratch("relay");
    let mut spec = fake("relay", &dir);
    spec.remote = Some(relay_target(&dir));
    let engine = Engine::default();
    engine.start(spec).unwrap();
    let endpoint = engine.endpoint(Duration::from_secs(20)).unwrap();
    assert_eq!(endpoint.port, 40005);
    assert_eq!(endpoint.token.len(), 64);
    assert_eq!(
        endpoint.press, None,
        "the relay has no press key: the server's gateway adds it"
    );
    let deadline = Instant::now() + Duration::from_secs(10);
    while engine.remote_state() != Some(crate::remote::RemoteState::SignedOut) {
        assert!(Instant::now() < deadline, "the relay's state never arrived");
        thread::sleep(Duration::from_millis(20));
    }
    // Back to this computer: the relay is stopped, the engine started, with a token of its own.
    let local = scratch("relay-back");
    engine.restart(fake("attach", &local)).unwrap();
    let back = engine.endpoint(Duration::from_secs(20)).unwrap();
    assert_eq!(back.port, 40003);
    assert_eq!(
        back.press, None,
        "an engine another launcher holds gives this window no press key"
    );
    assert_eq!(engine.remote_state(), None);
    engine.stop();
}

#[test]
fn a_one_shot_hands_over_its_stdin_and_answers_its_line_or_times_out() {
    let dir = scratch("one-shot");
    let spec = fake("one-shot", &dir);
    let env = [("LOCAL_TOKEN", "ab".repeat(32))];
    let run = |role: &str, stdin: &str, timeout: Duration| {
        crate::remote::run_one_shot(&spec.program, &spec.args, &spec.cwd, role, &env, stdin, timeout)
    };
    assert_eq!(
        run("sign-in", "the password", Duration::from_secs(20)),
        Ok("ok".to_owned())
    );
    assert_eq!(
        run("sign-in", "another", Duration::from_secs(20)),
        Err(crate::remote::RemoteError::WrongPassword)
    );
    assert_eq!(run("probe", "", Duration::from_secs(20)), Ok("ab".repeat(32)));
    let started = Instant::now();
    assert_eq!(
        run("hang", "", Duration::from_millis(800)),
        Err(crate::remote::RemoteError::Unreachable)
    );
    assert!(
        started.elapsed() < Duration::from_secs(10),
        "a hung one-shot was waited on"
    );
}

#[test]
fn press_line_parses_and_refuses_the_rest() {
    let key = "a1".repeat(32);
    assert_eq!(parse_press(&format!("engine-press key={key}\r\n")), Some(key.clone()));
    assert_eq!(
        parse_press(&format!("engine-press key={}", key.to_uppercase())),
        Some(key.clone())
    );
    assert_eq!(parse_press("engine-press key=short"), None);
    assert_eq!(parse_press(&format!("engine-press key={}", "zz".repeat(32))), None);
    assert_eq!(parse_press(&format!("engine-press key={key} extra=1")), None);
    assert_eq!(parse_press(&format!("engine-ready port=5 key={key}")), None);
    // A ready line is never a press line, and a press line is never a ready one.
    assert_eq!(parse_ready(&format!("engine-press key={key}")), None);
}
