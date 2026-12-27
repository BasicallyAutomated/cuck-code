/** The secret scan `/init` runs first: paths it never lists or reads (credentials, keys, environment files). */
const SENSITIVE: readonly RegExp[] = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.gnupg(\/|$)/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)\.git-credentials$/i,
  /\.(pem|key|p12|pfx|kdbx)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/i,
  /secret|credential|password|token/i,
];

export const isSecretPath = (path: string): boolean => SENSITIVE.some((pattern) => pattern.test(path));
