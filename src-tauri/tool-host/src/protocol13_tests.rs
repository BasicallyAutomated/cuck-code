//! Protocol 1.3's types serialize like the TypeScript reference, refuse unknown fields, and negotiate away from 1.2.

use serde_json::json;

use super::*;
use crate::protocol::{HostHello, PROTOCOL_MINOR, protocol_version};

#[test]
fn the_host_announces_1_3() {
    // 1.3 or a later minor: 1.4 added only the language-server tools (A5.4), 1.5 only the negotiated tree frames.
    assert!(["1.3", "1.4", "1.5"].contains(&protocol_version().as_str()));
}

#[test]
fn reports_round_trip_in_the_typescript_shape() {
    let idle = json!({ "inputIdleSeconds": 900, "screenLocked": true, "outsideHours": null, "sampledAt": 1 });
    let parsed: IdleReport = serde_json::from_value(idle.clone()).unwrap();
    assert_eq!(parsed.input_idle_seconds, Some(900));
    assert_eq!(serde_json::to_value(&parsed).unwrap(), idle);
    let caps = json!({
        "os": "linux", "osVersion": "24.04", "arch": "x86_64",
        "cpu": { "cores": 16, "model": null }, "memoryBytes": 68_719_476_736_u64,
        "gpus": [{ "vendor": "nvidia", "name": "RTX 3080", "vramBytes": 10_737_418_240_u64 }]
    });
    let parsed: CapabilityReport = serde_json::from_value(caps.clone()).unwrap();
    assert_eq!(parsed.gpus[0].vendor, GpuVendor::Nvidia);
    assert_eq!(serde_json::to_value(&parsed).unwrap(), caps);
    let mut extra = caps;
    extra["nope"] = json!(1);
    assert!(serde_json::from_value::<CapabilityReport>(extra).is_err());
}

#[test]
fn screen_frames_round_trip_with_their_type() {
    let order = json!({ "type": "screen.capture", "s": "a", "id": "c1", "maxEdge": 1280, "format": "png" });
    let capture: ScreenCapture = decode_frame("screen.capture", &order).unwrap();
    assert_eq!(capture.max_edge, Some(1280));
    assert_eq!(encode_frame("screen.capture", &capture).unwrap(), order);
    assert!(
        decode_frame::<ScreenCapture>(
            "screen.capture",
            &json!({ "type": "screen.capture", "s": "a", "id": "c", "x": 1 })
        )
        .is_err()
    );
    assert!(decode_frame::<ScreenCapture>("lane.push", &order).is_err());

    let ok = json!({
        "s": "a", "id": "c1", "ok": true, "mediaType": "image/png", "width": 2, "height": 1, "bytes": 9,
        "sha256": "0".repeat(64), "capturedAt": 5
    });
    assert!(matches!(
        serde_json::from_value::<ScreenCaptureResult>(ok.clone()).unwrap(),
        ScreenCaptureResult::Captured(_)
    ));
    let refused = json!({ "s": "a", "id": "c1", "ok": false, "reason": "no_display", "error": "headless" });
    let parsed: ScreenCaptureResult = serde_json::from_value(refused.clone()).unwrap();
    assert!(matches!(
        parsed,
        ScreenCaptureResult::Refused(ScreenRefused {
            reason: ScreenRefusal::NoDisplay,
            ..
        })
    ));
    assert_eq!(serde_json::to_value(&parsed).unwrap(), refused);
    // `ok: true` with a refusal's fields is neither arm.
    let mut mixed = refused;
    mixed["ok"] = json!(true);
    assert!(serde_json::from_value::<ScreenCaptureResult>(mixed).is_err());
}

#[test]
fn lane_frames_round_trip_with_their_type() {
    let clone = json!({
        "type": "lane.clone", "s": "a", "id": "t1", "laneId": "l1", "path": "/v1/transfers/x", "token": "k",
        "branch": "lane/a", "folder": "lane-a", "base": "a".repeat(40), "head": "b".repeat(40), "size": 10,
        "sha256": "c".repeat(64)
    });
    let order: LaneClone = decode_frame("lane.clone", &clone).unwrap();
    assert_eq!(encode_frame("lane.clone", &order).unwrap(), clone);
    let push = json!({
        "type": "lane.push", "s": "a", "id": "t2", "laneId": "l1", "path": "/v1/transfers/y", "token": "k",
        "branch": "lane/a", "base": "a".repeat(40), "maxBytes": 1024
    });
    let order: LanePush = decode_frame("lane.push", &push).unwrap();
    assert_eq!(encode_frame("lane.push", &order).unwrap(), push);
    let done =
        json!({ "s": "a", "id": "t2", "laneId": "l1", "op": "push", "ok": true, "head": "d".repeat(40), "size": 0 });
    assert!(matches!(
        serde_json::from_value::<LaneResult>(done).unwrap(),
        LaneResult::Done(LaneDone { op: LaneOp::Push, .. })
    ));
    let failed = json!({ "s": "a", "id": "t2", "laneId": "l1", "op": "clone", "ok": false, "error": "disk full" });
    assert!(matches!(
        serde_json::from_value::<LaneResult>(failed).unwrap(),
        LaneResult::Failed(_)
    ));
}

#[test]
fn a_1_3_frame_is_refused_for_a_1_2_peer_and_needs_an_announcement() {
    let refused = check_peer_frame("screen.capture", "1.2", &[]).expect("refused");
    assert_eq!(refused.code, ErrorCode::ProtocolError);
    let details = refused.details.unwrap();
    assert_eq!(details["needs"], "1.3");
    assert_eq!(details["peer"], "1.2");
    // A 1.2 frame still goes to a 1.2 peer.
    assert!(check_peer_frame("transfer", "1.2", &[]).is_none());
    // A 1.3 peer that announces nothing gets `unsupported`; one that announces it gets the frame.
    assert_eq!(
        check_peer_frame("lane.clone", "1.3", &[]).unwrap().code,
        ErrorCode::Unsupported
    );
    assert!(check_peer_frame("lane.clone", "1.3", &["lane.clone".to_owned()]).is_none());
    assert_eq!(
        check_peer_frame("lane.clone", "2.0", &[]).unwrap().code,
        ErrorCode::ProtocolError
    );
    // A newer minor agrees on ours (1.4 since A5.4's language-server tools).
    assert_eq!(agreed_version("1.9"), Some((1, PROTOCOL_MINOR)));
    assert_eq!(agreed_version("1.2"), Some((1, 2)));
}

#[test]
fn hello_leaves_the_1_3_reports_out_until_they_are_set() {
    let hello = HostHello {
        protocol: protocol_version(),
        host: crate::protocol::HostInfo {
            name: "t".into(),
            version: "0".into(),
            platform: "linux".into(),
        },
        tools: vec![],
        limits: crate::protocol::HostLimits::default(),
        permission_mode: crate::protocol::PermissionMode::Ask,
        enforcement: None,
        idle: None,
        capabilities: None,
        frames: None,
    };
    let value = serde_json::to_value(&hello).unwrap();
    assert!(value.get("idle").is_none() && value.get("capabilities").is_none() && value.get("frames").is_none());
    let with = HostHello {
        idle: Some(IdleReport {
            input_idle_seconds: None,
            screen_locked: Some(false),
            outside_hours: None,
            sampled_at: 3,
        }),
        frames: Some(vec!["screen.capture"]),
        ..hello
    };
    let value = serde_json::to_value(&with).unwrap();
    assert_eq!(value["idle"]["screenLocked"], false);
    assert_eq!(value["frames"][0], "screen.capture");
}
