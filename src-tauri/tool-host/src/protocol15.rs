//! Protocol 1.5's types, the Rust mirror of `packages/tool-host/src/protocol/worker-trees.ts` field for field: the
//! device-level working-tree frames `tree.inventory` (worker → hub), `tree.create` / `tree.sync` / `tree.push` /
//! `tree.wipe` (hub → worker) and `tree.result` (worker → hub). They carry no `s`: a tree outlives every session and
//! lease. The handlers are `crate::worker::trees`; the negotiation is `crate::protocol13::frame_since`.
//!
//! Orders from the hub are read leniently (an unknown field is ignored, so a minor that adds an optional field, as
//! `source` was added, reaches an older worker unharmed) and checked strictly by `crate::worker::trees`; what this
//! worker SENDS is exactly the TypeScript shape (`protocol15_tests.rs` runs the shared fixtures).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::protocol13::Flag;

/// The most trees one inventory names.
pub const TREE_INVENTORY_MAX: usize = 500;
/// A device sends a changed inventory at most this often (the first after a connect is never delayed).
pub const TREE_INVENTORY_MIN_INTERVAL_MS: u64 = 5_000;

/// The git config keys a device writes in a tree it makes (and reads to know it made it).
pub mod git_config {
    pub const TREE: &str = "cuck.tree";
    pub const PROJECT: &str = "cuck.project";
    pub const SYNCED_COMMIT: &str = "cuck.syncedCommit";
    /// Written by lane clones before 1.5.
    pub const LANE: &str = "cuck.lane";
    /// The declared local inputs of the create (JSON array), for `missingInputs`.
    pub const INPUTS: &str = "cuck.inputs";
}

/// One Cuck Code tree as its device sees it (`TreeReport`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TreeReport {
    pub tree_id: Option<String>,
    pub project_id: Option<String>,
    pub lane_id: Option<String>,
    pub folder: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub synced_commit: Option<String>,
    pub dirty_files: u64,
    pub ahead_of_synced: Option<u64>,
    pub missing_inputs: Vec<String>,
}

/// `tree.inventory` (worker → hub), without its `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TreeInventory {
    pub trees: Vec<TreeReport>,
    pub complete: bool,
    /// projectId → whether this device keeps a source; the built-in worker keeps none (`{}`).
    pub input_sources: BTreeMap<String, bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TreeInputMode {
    Link,
    Copy,
}

/// How a declared local input reaches a new tree (`TreeInputOrder`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeInputOrder {
    pub path: String,
    pub mode: TreeInputMode,
}

/// A server-kept local-input source for one project on this device (`TreeInputSourceOrder`).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeInputSourceOrder {
    pub root: Option<String>,
    #[serde(default)]
    pub paths: BTreeMap<String, String>,
}

/// `tree.create` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeCreate {
    pub id: String,
    pub tree_id: String,
    pub project_id: String,
    pub folder: String,
    pub branch: String,
    pub base: String,
    pub head: String,
    pub path: String,
    pub token: String,
    pub size: u64,
    pub sha256: String,
    pub inputs: Vec<TreeInputOrder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<TreeInputSourceOrder>,
}

/// `tree.sync` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeSync {
    pub id: String,
    pub tree_id: String,
    pub branch: String,
    pub from: String,
    pub head: String,
    pub path: String,
    pub token: String,
    pub size: u64,
    pub sha256: String,
    pub fast_forward: bool,
}

/// `tree.push`'s `wip`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TreeWip {
    pub branch: String,
    pub message: String,
}

/// `tree.push` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreePush {
    pub id: String,
    pub tree_id: String,
    pub branch: String,
    pub base: String,
    pub max_bytes: u64,
    pub path: String,
    pub token: String,
    pub wip: Option<TreeWip>,
}

/// `tree.wipe` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeWipe {
    pub id: String,
    pub tree_id: String,
    pub discard: bool,
    pub expect_head: Option<String>,
}

/// One hub order, by its `type`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TreeOrder {
    Create(TreeCreate),
    Sync(TreeSync),
    Push(TreePush),
    Wipe(TreeWipe),
}

impl TreeOrder {
    #[must_use]
    pub const fn op(&self) -> TreeOp {
        match self {
            Self::Create(_) => TreeOp::Create,
            Self::Sync(_) => TreeOp::Sync,
            Self::Push(_) => TreeOp::Push,
            Self::Wipe(_) => TreeOp::Wipe,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TreeOp {
    Create,
    Sync,
    Push,
    Wipe,
}

impl TreeOp {
    /// The op of a `tree.<op>` order type; `None` for anything else.
    #[must_use]
    pub fn of_type(kind: &str) -> Option<Self> {
        match kind {
            "tree.create" => Some(Self::Create),
            "tree.sync" => Some(Self::Sync),
            "tree.push" => Some(Self::Push),
            "tree.wipe" => Some(Self::Wipe),
            _ => None,
        }
    }
}

/// Why a device did not do a tree order (`TREE_REFUSALS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TreeRefusal {
    NotCuckTree,
    NotFound,
    Dirty,
    Changed,
    Busy,
    Diverged,
    TooLarge,
    Exists,
    Error,
}

/// A done order's answer fields (`TreeResult` with `ok: true`).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeDone {
    pub tree: Option<TreeReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fetched: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fast_forwarded: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_inputs: Option<Vec<String>>,
}

/// `tree.result` (worker → hub), without its `type`.
#[allow(clippy::large_enum_variant)] // one per order, serialized at once: boxing buys nothing
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TreeResultMessage {
    Done {
        id: String,
        #[serde(rename = "treeId")]
        tree_id: String,
        op: TreeOp,
        ok: Flag<true>,
        #[serde(flatten)]
        done: TreeDone,
    },
    Failed {
        id: String,
        #[serde(rename = "treeId")]
        tree_id: String,
        op: TreeOp,
        ok: Flag<false>,
        reason: TreeRefusal,
        error: String,
    },
}

/// An order's outcome before it is addressed: done, or refused with a reason.
pub type TreeOutcome = Result<TreeDone, (TreeRefusal, String)>;

impl TreeResultMessage {
    /// The answer to order `id` on `tree_id`; an error text is cut to 500 characters, as the hub keeps it.
    #[must_use]
    pub fn new(id: &str, tree_id: &str, op: TreeOp, outcome: TreeOutcome) -> Self {
        match outcome {
            Ok(done) => Self::Done {
                id: id.to_owned(),
                tree_id: tree_id.to_owned(),
                op,
                ok: Flag,
                done,
            },
            Err((reason, error)) => Self::Failed {
                id: id.to_owned(),
                tree_id: tree_id.to_owned(),
                op,
                ok: Flag,
                reason,
                error: error.chars().take(500).collect(),
            },
        }
    }
}

/// The frames a device announces to have working trees at all (`TREE_BASE_FRAMES`).
pub const TREE_BASE_FRAMES: [&str; 3] = ["tree.inventory", "tree.wipe", "tree.result"];
/// The frames that move bytes over the hub's HTTPS (`TREE_TRANSFER_FRAMES`): announced only with a transport.
pub const TREE_TRANSFER_FRAMES: [&str; 3] = ["tree.create", "tree.sync", "tree.push"];
/// Every 1.5 frame (`FRAMES_ADDED_IN_1_5`).
pub const FRAMES_ADDED_IN_1_5: [&str; 6] = [
    "tree.inventory",
    "tree.create",
    "tree.sync",
    "tree.push",
    "tree.wipe",
    "tree.result",
];

#[cfg(test)]
#[path = "protocol15_tests.rs"]
mod tests;
