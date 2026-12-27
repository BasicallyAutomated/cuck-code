/**
 * User-facing error copy keyed by contract ApiErrorCode (src/api/contract/errors.ts). The UI never
 * renders ApiError.message; it renders these.
 */
export const errors = {
  title: 'Something went wrong',
  retry: 'Try again',
  details: 'Details',
  requestId: 'Request ID: {requestId}',
  code: {
    network: 'You appear to be offline. Check your connection and try again.',
    timeout: 'The request took too long. Try again.',
    unauthorized: 'Your session has expired. Sign in again.',
    forbidden: 'You don’t have access to this.',
    not_found: 'This item could not be found.',
    conflict: 'This changed somewhere else. Reload and try again.',
    rate_limited: 'Too many requests. Wait a moment and try again.',
    validation: 'Some of the information isn’t valid.',
    server: 'The server had a problem. Try again.',
    unavailable: 'The service is temporarily unavailable.',
    stream_interrupted: 'The response was interrupted.',
    cancelled: 'The request was cancelled.',
    unknown: 'An unexpected error occurred.',
    limit_reached: 'You’ve reached your plan’s limit. Upgrade your plan to continue.',
    quota_exceeded: 'There’s no room for more. Delete something first, then try again.',
    reauth_required: 'Confirm it’s you to continue.',
    signed_out: 'You’re signed out of the server this works on. Sign in again to keep working.',
    certificate_changed:
      'The server presented a different certificate, so nothing was sent. Check its new fingerprint.',
    engine_unreachable: 'The app’s engine isn’t answering. Check that it’s running, then try again.',
    model_unavailable:
      'The model you picked couldn’t answer, and no other model was used in its place. Pick another model, then Retry.',
    spend_paused:
      'AI spending is paused for your organisation (the spend tripwire tripped). An admin can resume it on the Spending tab, or pick a local model for this chat.',
    session_in_terminal: 'This chat is open in the terminal. End the terminal session to chat here.',
    reply_running: 'A reply is still being written here. Wait for it to finish, or stop it, then try again.',
    ssh_host_key_changed: 'The machine presented a different host key than the one pinned, so it wasn’t trusted.',
    ssh_auth_failed: 'The machine refused the key. Put the public key in the account’s authorized_keys.',
    ssh_credential_refused: 'The private key couldn’t be read. Check it’s an OpenSSH key and its passphrase.',
    ssh_unreachable: 'The machine couldn’t be reached at that host and port.',
    ssh_timeout: 'The machine didn’t answer in time.',
    ssh_no_sftp: 'The machine doesn’t offer SFTP, which the agent’s file tools need.',
    ssh_not_posix: 'The machine has no POSIX shell (Windows machines aren’t supported).',
    ssh_no_folder: 'The folder isn’t on the machine, or its account can’t open it.',
  },
} as const;
