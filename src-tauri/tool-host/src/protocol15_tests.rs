//! Protocol 1.5's frames against the shared examples (`packages/tool-host/src/protocol/worker-trees.fixtures.json`, which
//! the TypeScript side parses with the hub's own readers): every order decodes, every worker frame this side writes is
//! equal to its example, and the tree frames negotiate like the TypeScript `FRAME_SINCE` says.

use serde_json::{Value, json};

use super::*;
use crate::protocol13::{FRAMES_ADDED_IN_1_3, check_peer_frame, decode_frame, encode_frame, frame_since};

const FIXTURES: &str = include_str!("../../../packages/tool-host/src/protocol/worker-trees.fixtures.json");

fn fixtures() -> Value {
    serde_json::from_str(FIXTURES).unwrap()
}

#[test]
fn every_order_example_decodes_into_its_struct() {
    let all = fixtures();
    let orders = &all["orders"];
    let create: TreeCreate = decode_frame("tree.create", &orders["tree.create"]).unwrap();
    assert_eq!(create.inputs[1].mode, TreeInputMode::Copy);
    let source = create.source.as_ref().unwrap();
    assert_eq!(source.root.as_deref(), Some("/srv/nested-game"));
    assert_eq!(source.paths["RawAssets"], "/mnt/nas/discs");
    // What this side would write back is the example itself (the struct holds every field).
    assert_eq!(encode_frame("tree.create", &create).unwrap(), orders["tree.create"]);
    let sync: TreeSync = decode_frame("tree.sync", &orders["tree.sync"]).unwrap();
    assert!(sync.fast_forward);
    assert_eq!(encode_frame("tree.sync", &sync).unwrap(), orders["tree.sync"]);
    let push: TreePush = decode_frame("tree.push", &orders["tree.push"]).unwrap();
    assert_eq!(push.wip.as_ref().unwrap().branch, "wip/feature/x");
    assert_eq!(encode_frame("tree.push", &push).unwrap(), orders["tree.push"]);
    let wipe: TreeWipe = decode_frame("tree.wipe", &orders["tree.wipe"]).unwrap();
    assert!(wipe.discard);
    assert_eq!(encode_frame("tree.wipe", &wipe).unwrap(), orders["tree.wipe"]);
    // A wrong type is refused; a create without `source` (every worker before the hub-linked one) still decodes.
    assert!(decode_frame::<TreeWipe>("tree.wipe", &orders["tree.push"]).is_err());
    let mut plain = orders["tree.create"].clone();
    plain.as_object_mut().unwrap().remove("source");
    let plain: TreeCreate = decode_frame("tree.create", &plain).unwrap();
    assert!(plain.source.is_none());
    // An optional field a later minor adds reaches this worker unharmed.
    let mut later = orders["tree.wipe"].clone();
    later["somethingNew"] = json!(1);
    assert!(decode_frame::<TreeWipe>("tree.wipe", &later).is_ok());
}

#[test]
fn the_worker_frames_this_side_writes_equal_the_examples() {
    let all = fixtures();
    let worker = &all["worker"];
    let inventory: TreeInventory = decode_frame("tree.inventory", &worker["tree.inventory"]).unwrap();
    assert_eq!(inventory.trees.len(), 2);
    assert_eq!(
        encode_frame("tree.inventory", &inventory).unwrap(),
        worker["tree.inventory"]
    );
    for name in [
        "tree.result.create",
        "tree.result.sync",
        "tree.result.push",
        "tree.result.wipe",
        "tree.result.refused",
    ] {
        let example = &worker[name];
        let parsed: TreeResultMessage = decode_frame("tree.result", example).unwrap();
        assert_eq!(&encode_frame("tree.result", &parsed).unwrap(), example, "{name}");
    }
    // Built the way the handlers build it: equal too.
    let refused = TreeResultMessage::new(
        "op-4",
        "tree-1",
        TreeOp::Wipe,
        Err((
            TreeRefusal::NotCuckTree,
            "tree tree-1 is not a working tree this device made".to_owned(),
        )),
    );
    assert_eq!(
        encode_frame("tree.result", &refused).unwrap(),
        worker["tree.result.refused"]
    );
    let wiped = TreeResultMessage::new("op-4", "tree-1", TreeOp::Wipe, Ok(TreeDone::default()));
    assert_eq!(encode_frame("tree.result", &wiped).unwrap(), worker["tree.result.wipe"]);
    // A report with an unknown field is not this side's shape.
    let mut extra = worker["tree.inventory"]["trees"][0].clone();
    extra["nope"] = json!(true);
    assert!(serde_json::from_value::<TreeReport>(extra).is_err());
}

#[test]
fn a_long_error_is_cut_like_the_hub_keeps_it() {
    let long = TreeResultMessage::new("o", "t", TreeOp::Push, Err((TreeRefusal::Error, "x".repeat(900))));
    let TreeResultMessage::Failed { error, .. } = long else {
        panic!("a refusal");
    };
    assert_eq!(error.chars().count(), 500);
}

#[test]
fn the_tree_frames_negotiate_at_1_5_and_need_their_announcement() {
    // FRAME_SINCE: every tree frame is 1.5 (the devices contract left them `None` here: the gap this lane closed).
    for frame in FRAMES_ADDED_IN_1_5 {
        assert_eq!(frame_since(frame), Some(5), "{frame}");
    }
    for frame in FRAMES_ADDED_IN_1_3 {
        assert_eq!(frame_since(frame), Some(3), "{frame}");
    }
    assert_eq!(frame_since("tree.nope"), None);
    let too_old = check_peer_frame("tree.wipe", "1.4", &["tree.wipe".to_owned()]).unwrap();
    assert_eq!(too_old.details.unwrap()["needs"], "1.5");
    assert_eq!(
        check_peer_frame("tree.create", "1.5", &[]).unwrap().code,
        crate::protocol::ErrorCode::Unsupported
    );
    assert!(check_peer_frame("tree.create", "1.5", &["tree.create".to_owned()]).is_none());
    // The base and transfer sets together are the whole 1.5 set.
    let mut both: Vec<&str> = TREE_BASE_FRAMES
        .iter()
        .chain(TREE_TRANSFER_FRAMES.iter())
        .copied()
        .collect();
    both.sort_unstable();
    let mut all = FRAMES_ADDED_IN_1_5.to_vec();
    all.sort_unstable();
    assert_eq!(both, all);
}
