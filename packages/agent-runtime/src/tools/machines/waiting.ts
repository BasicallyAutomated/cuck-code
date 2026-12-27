/**
 * How to wait on a machine (backlog polling-sleep-loop-waste, blind-poll-sleeps): run_on_machine and ssh run one
 * command in a lease opened for it and ended with it, so a machine keeps no job the app could wait on (a worker's lease
 * ending even stops what it started). Until it does, the tools say how to wait in ONE call that ends on the event, and
 * point a long job across machines at start_test_run, which follows each role's state, exit and output itself.
 */
export const MACHINE_WAIT_ADVICE =
  'A job started in the background ends when this call’s lease does, so start it and wait for it in the SAME call ' +
  'with `timeoutMs`: `nohup … > job.log 2>&1 & p=$!; timeout 300 tail --pid=<pid> -f /dev/null; tail -n 40 job.log` ' +
  '(with <pid> as $p) for its exit, or `timeout 300 sh -c \'until grep -qE "ready|error" job.log; do sleep 1; done\'` for a ' +
  'line. Never a sleep, or a sleep and a grep, per call. A job that must outlive one call (a server, a long test run, ' +
  'a job across machines) belongs in start_test_run where it is offered: it keeps it alive and tells its state, exit ' +
  'and output.';
