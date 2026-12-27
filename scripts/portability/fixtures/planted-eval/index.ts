/** The negative control: code a plugin host refuses. The check must report it. */
// eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func -- the planted finding the check must report
export const compiled = (body: string): unknown => new Function(body);
