/** The CLI's version, for the status line's data and for saved feedback. */
import cliPackage from '../../package.json' with { type: 'json' };

export const VERSION_LABEL: string = cliPackage.version;
