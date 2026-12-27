//! The server choice's pure parts: the address and fingerprint checks, the stored choice, the relay's lines, and
//! where its entry is. The relay launch itself (and a restart back to this computer) is proven with the fake engine
//! in `engine_tests.rs`; the relay's behaviour against a real HTTPS gateway in server/core/remote/remote.test.ts.

use super::*;

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("remote-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn an_address_is_an_https_origin_or_refused() {
    assert_eq!(check_url("192.0.2.6:47800"), Ok("https://192.0.2.6:47800".to_owned()));
    assert_eq!(
        check_url(" HTTPS://Box.Local:47800/ "),
        Ok("https://box.local:47800".to_owned())
    );
    assert_eq!(
        check_url("https://code.example.com:443"),
        Ok("https://code.example.com".to_owned())
    );
    assert_eq!(check_url("http://192.0.2.6:47800"), Err(RemoteError::PlainHttp));
    for bad in [
        "",
        "https://",
        "https://a:b@host",
        "https://host/app",
        "https://host?x=1",
        "https://host#x",
        "ftp://host",
        "host name",
        "https://host:0",
        "https://host:99999",
        "https://host:12ab",
        "https://[::1]:47800",
        "https://-host",
        "https://host:1:2",
    ] {
        assert_eq!(check_url(bad), Err(RemoteError::InvalidAddress), "{bad}");
    }
    assert_eq!(
        check_url(&format!("https://{}", "a".repeat(300))),
        Err(RemoteError::InvalidAddress)
    );
}

#[test]
fn a_fingerprint_is_64_hex_however_it_was_shown() {
    let hex = "ca".repeat(32);
    let shown = hex
        .to_uppercase()
        .as_bytes()
        .chunks(2)
        .map(|pair| std::str::from_utf8(pair).unwrap())
        .collect::<Vec<_>>()
        .join(":");
    assert_eq!(check_fingerprint(&shown), Ok(hex.clone()));
    assert_eq!(check_fingerprint(&format!("sha256:{hex}")), Ok(hex.clone()));
    assert_eq!(check_fingerprint(&format!(" {hex} ")), Ok(hex.clone()));
    assert_eq!(check_fingerprint(&hex[2..]), Err(RemoteError::InvalidFingerprint));
    assert_eq!(
        check_fingerprint(&hex.replace('c', "g")),
        Err(RemoteError::InvalidFingerprint)
    );
}

#[test]
fn the_choice_round_trips_and_a_tampered_one_is_this_computer() {
    let config = scratch("choice");
    let data = config.join("data");
    std::fs::create_dir_all(&data).unwrap();
    assert_eq!(load_choice(&config), None);
    let choice = RemoteChoice {
        url: "https://192.0.2.6:47800".to_owned(),
        fingerprint: "ab".repeat(32),
    };
    save_choice(&config, &choice).unwrap();
    assert_eq!(load_choice(&config), Some(choice));
    // Hand-edited to plain HTTP, or to a fingerprint that is not one: no server is used.
    std::fs::write(
        config.join(CHOICE_FILE),
        format!(
            r#"{{"url":"http://192.0.2.6:47800","fingerprint":"{}"}}"#,
            "ab".repeat(32)
        ),
    )
    .unwrap();
    assert_eq!(load_choice(&config), None);
    std::fs::write(
        config.join(CHOICE_FILE),
        r#"{"url":"https://192.0.2.6:47800","fingerprint":"nope"}"#,
    )
    .unwrap();
    assert_eq!(load_choice(&config), None);
    std::fs::write(data.join(SESSION_FILE), "session").unwrap();
    clear_choice(&config, &data);
    assert!(!config.join(CHOICE_FILE).exists());
    assert!(!data.join(SESSION_FILE).exists());
}

#[test]
fn the_relays_lines_parse_and_nothing_else_does() {
    assert_eq!(parse_state_line("relay-state ready\n"), Some(RemoteState::Ready));
    assert_eq!(parse_state_line("relay-state signed-out"), Some(RemoteState::SignedOut));
    assert_eq!(
        parse_state_line("relay-state pin-mismatch"),
        Some(RemoteState::PinMismatch)
    );
    assert_eq!(
        parse_state_line("relay-state unreachable"),
        Some(RemoteState::Unreachable)
    );
    assert_eq!(
        parse_state_line("relay-state connecting"),
        Some(RemoteState::Connecting)
    );
    assert_eq!(parse_state_line("relay-state other"), None);
    assert_eq!(parse_state_line("{\"msg\":\"relay-state ready\"}"), None);
    assert_eq!(parse_state_line("engine-ready port=5"), None);

    assert_eq!(parse_answer("sign-in", "remote-sign-in ok"), Some(Ok("ok".to_owned())));
    assert_eq!(
        parse_answer("sign-in", "remote-sign-in error=locked"),
        Some(Err(RemoteError::Locked))
    );
    assert_eq!(
        parse_answer("sign-in", "remote-sign-in error=pin-mismatch"),
        Some(Err(RemoteError::PinMismatch))
    );
    assert_eq!(
        parse_answer("sign-in", "remote-sign-in error=something-new"),
        Some(Err(RemoteError::Failed))
    );
    assert_eq!(
        parse_answer("probe", &format!("remote-probe fingerprint={}", "EF".repeat(32))),
        Some(Ok("ef".repeat(32)))
    );
    assert_eq!(
        parse_answer("probe", "remote-probe fingerprint=short"),
        Some(Err(RemoteError::Failed))
    );
    assert_eq!(
        parse_answer("sign-out", "remote-sign-out done"),
        Some(Ok("done".to_owned()))
    );
    // Another role's line, or noise, is not this role's answer.
    assert_eq!(parse_answer("probe", "remote-sign-in ok"), None);
    assert_eq!(parse_answer("sign-in", "remote-sign-inx ok"), None);
    assert_eq!(parse_answer("sign-in", "running 1 test"), None);
}

#[test]
fn the_relay_entry_sits_beside_the_engines() {
    let engine = std::env::temp_dir().join("resources").join("engine");
    let remote = |tree: PathBuf| tree.join("core").join("remote").join("main.ts");
    let shipped = engine.join("boot.ts");
    assert_eq!(relay_entry(&shipped), Some(remote(engine.join("server"))));
    let server = std::env::temp_dir().join("checkout").join("server");
    assert_eq!(relay_entry(&server.join("main.ts")), Some(remote(server)));
    let data = std::env::temp_dir().join("data");
    let target = target_for(
        &[shipped],
        &data,
        RemoteChoice {
            url: "https://h:1".to_owned(),
            fingerprint: "ab".repeat(32),
        },
    )
    .unwrap();
    assert_eq!(target.session_file, data.join(SESSION_FILE));
    assert_eq!(target.args.len(), 1);
}

#[test]
fn errors_and_states_reach_the_webview_as_codes() {
    assert_eq!(
        serde_json::to_string(&RemoteError::WrongPassword).unwrap(),
        "\"wrong-password\""
    );
    assert_eq!(
        serde_json::to_value(RemoteStatus::Local).unwrap(),
        serde_json::json!({ "mode": "local" })
    );
    assert_eq!(
        serde_json::to_value(RemoteStatus::Server {
            url: "https://h:1".to_owned(),
            fingerprint: "ab".repeat(32),
            state: RemoteState::SignedOut,
        })
        .unwrap(),
        serde_json::json!({ "mode": "server", "url": "https://h:1", "fingerprint": "ab".repeat(32), "state": "signed-out" })
    );
}
