# The LAN swarm's proofs

The proofs of [the LAN swarm](lan-swarm.md) (L.23), each with its negative control and mutants.

`server/features/swarm/verify-swarm.test.ts`, the whole line as one story on one pair: three real local apps (Alpha and
Bravo pair, Charlie never does; B's local sandbox on, so a Linux machine with bubblewrap). A, B and C find each other;
A pairs by B's code and C trying the same code after A used it pairs nobody; a session on A runs a command in B's
runner at B's default Sandbox, audited on A; B lists its folders at Sandbox (it can sandbox its engine: the lease's
own check) and A's session moves to B's Claude Code (a stand-in) there, the turn
runs in B's sandbox and streams back, and from inside it writes only its project folder; with A's own ceiling for B at
Full, B's Sandbox ceiling refuses a Direct lease; at Direct a lane of A's repository is placed on B and B's commit comes
back, a screenshot is refused, at Full B's screen comes back; B pairs with A too, and A's change to B's ceiling for
Alpha is refused while B's switch is off, then with it on raises it to Direct (B's Direct lease on A runs) and lowers
it to Sandbox (that lease ends at once and B's machines refuse a new one), each change recorded on B; C sees A and B
and has no machine, lease, engine or Runs on choice, and a forged code pairs nobody. Mutants (`verify-swarm-mutants.sh`,
which runs only in an rq copy, never in a worktree): pairing skipped, the peer ceiling ignored, a remote ceiling change
recorded as applied but never made. `server/features/swarm/port-range.test.ts`: a forward to a port outside
1024–65535 is refused before `port.open` is sent and the link and its sessions stay; its control (the hub's range check
removed, the old code) shows the worker dropping the whole link.

`server/features/swarm/verify-lan-swarm.test.ts`: three real local apps (SQLite, their own folders, certificates
and launch tokens) on loopback addresses as their chosen interface, a fake Docker bridge beside it. A, B and C
find each other and nothing is heard on the bridge; A pairs with B by B's code (refused for C before it leaves A);
a session on A runs a command on B in B's runner, audited on A; with A's own ceiling at Direct, B's Sandbox ceiling
refuses a Direct lease, then B's Direct lets it run directly, then lowering it ends that session; Accept workers
off and on; C sees A and B but can lease nothing and sees no projects. Mutants (`verify-lan-swarm-mutants.sh`):
pairing skipped, ceiling ignored, beacons on every interface; each is caught. Unit: `swarm-units.test.ts`,
`tests/unit/code/local-swarm.test.tsx`.

`server/features/swarm/verify-swarm-peer.test.ts`: two real local apps paired both ways. At B's Sandbox ceiling a
sandboxed session runs and a terminal and a port forward are refused; at Direct a terminal on B answers and a port
forward reaches a service on B's loopback (a port nothing listens on is refused, the link stays up); a branch of A's
repository is synced into a folder on B and B's commit collected back; A's fleet board lists B; `cuck serve status
--peer Bravo` and `machines --peer Bravo` read B through A's engine (an unknown box and a change are refused); a key
B never paired is refused (`unknown_machine`) and a code B never made pairs nobody. Mutant
(`verify-swarm-peer-mutants.sh`): the terminal served at Sandbox.
Unit: `tests/unit/features/fleet/swarm-peer.test.tsx`. <!-- feature: fleet -->

`server/features/swarm/verify-swarm-control.test.ts`: two real local apps paired both ways. A change to one of B's
machines' ceilings asked by A is refused while B's switch is off (the ceiling stays; B shows it refused, from Alpha),
and through `cuck serve ceiling --peer` too; B turns it on (`cuck serve remote-changes on`): A's change and `cuck serve
ceiling --peer` are applied and shown, an unknown machine is refused and recorded, B's ceiling for A is untouched;
`cuck serve accept-workers --peer Bravo off` closes B's gateway to A until B turns it on again. `cuck serve status` on
A lists Bravo online; on B it says one box may use it and changes are allowed. A lane of A's repository is placed on
B, committed there and pushed back to A's branch. A screenshot of B's screen (a stand-in display) is refused at B's
Direct ceiling and comes back at Full. A session's swarm tools list B, post work that B's session takes once (A's
other session is refused) and finishes, run a command in B's sandbox, and are refused Direct at B's Sandbox ceiling;
the agents folder offers them only with SWARM attached, and the room tools name `room: "swarm"`. Mutant
(`verify-swarm-control-mutants.sh`, on a copy: it edits the file in place; it runs the proof unmutated first): a
change applied with the switch off.

`server/features/swarm/verify-swarm-coordination.test.ts`: two real local apps paired by B's code. A person's post in
A's room reaches B (relayed, at a session's boundary, read on demand) and is not in B's database; B's agent posts in
A's room and is not sent its own post back; an authority post is refused across the swarm. An item posted on A is
taken by B's session once: a second B session and A's own are refused, four sessions racing get it once, only its
holder finishes it. The person on B sees A's work and room over HTTP and takes the work once. A's session leases B's
Claude Code (a scripted stand-in, signed in with B's account): refused at B's default Sandbox, refused outside B's
folders, at Direct it answers, reports its cost and its permission prompt is answered on A; B lowering its ceiling
ends the lease at once. Accept workers off on B refuses A's coordination; on again, A is back. Mutants
(`verify-swarm-coordination-mutants.sh`): an item claimed twice, the engine ceiling ignored, a room post echoed back.

`server/features/sessions/verify-swarm-session-routing.test.ts`: two real local apps paired by B's code, with no engine
sandbox (`LOCAL_SANDBOX=off`). At B's default Sandbox, moving A's session to B's Claude Code is refused and the session stays here, and B lists no folders
for A (saying it needs Direct); an instance A is not paired with lists nothing, and a key B never paired cannot ask
(`unknown_machine`). At Direct B lists its project root and the folder in it (not a hidden one, not a link out of
them), the session moves to the folder picked from that list by B's name, a turn runs on B's engine in B's folder and
streams into A's reply and transcript (none of it in B's database), B's permission prompt is answered on A, and Stop on
A stops it. At None B is no choice and lists nothing. A session's agent moves it with `move_session_to_peer` (`auto`)
in Ask: denied, it stays here; approved at B's Sandbox, B refuses it; approved at Direct, it moves and its next turn runs
on B. B's swarm going away mid-turn ends the turn interrupted, the session `unavailable` and the next turn refused with
B named. Mutants (`verify-swarm-session-routing-mutants.sh`): the engine's text events dropped, a peer below Direct
accepted, the agent's move without approval, folders listed below Direct.
Unit: `src/features/code/views/runs-on/RunsOn.test.tsx` (the picker). <!-- feature: code -->

`server/features/swarm/verify-swarm-sandboxed-engine.test.ts`: two real local apps paired by B's code and a third that
never pairs; B's local sandbox on (a Linux machine with bubblewrap: the proof fails rather than skips without one). At
B's default Sandbox, A's session moves to B's Claude Code (a stand-in, probed inside), a turn runs in B's sandbox and
streams into A's reply (none of it in B's database), its config folder is its own and B's account folder unwritten, and
its permission prompt crosses the bridge and is answered on A. From inside it writes its project folder and nothing else
of B's (another project, B's app folder, the sign-ins, the engine state root, /tmp: none reaches B's disk), reaches
neither B's API port nor a service on B's loopback, reaches its stand-in provider and is refused a host that is not one
(403). At Direct it runs unconfined, as before. The unpaired third sees B and has no port to lease its engine through.
Mutant (`verify-swarm-sandboxed-engine-mutants.sh`, which runs the proof unmutated first): the lease admitted at Sandbox
but started unconfined. The coordination proof above also runs with `LOCAL_SANDBOX=off`, so its Sandbox refusal is the
no-sandbox one.
