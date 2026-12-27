/**
 * The ONE upload limit, read where a file is chosen (2026-12-20): Settings › Uploads and imports (./SettingsSection.tsx, which shares this query key, so a
 * saved change shows here at once), else the server's default; the server checks the same value
 * (server/features/storage/upload-limits.ts › uploadLimitsOf).
 */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../../../app/services.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const UPLOAD_LIMITS_QUERY_KEY = [...CODE_QUERY_KEY, 'upload-limits'] as const;

/**
 * The largest file an upload takes now, in bytes: 0 is no limit; null while it is not known yet (the server then
 * decides, and a chooser never guesses a limit of its own).
 */
export function useUploadMaxBytes(): number | null {
  const { api } = useServices();
  const limits = useQuery({
    queryKey: UPLOAD_LIMITS_QUERY_KEY,
    queryFn: ({ signal }) => api.getUploadLimits({ signal }),
  });
  return limits.data?.effective.uploadMaxBytes ?? null;
}

/** Whether `bytes` is over the limit (`useUploadMaxBytes`): never while the limit is unknown or none. */
export const overUploadLimit = (bytes: number, max: number | null): boolean => max !== null && max > 0 && bytes > max;
