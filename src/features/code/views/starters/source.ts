/** What the Starters gallery needs from the server (A5.8) as a port, like ../forks/source.ts. Mirrors server/features/starters. */
import { createContext, use } from 'react';

export type StarterLevel = 'hub' | 'org' | 'personal';
export type StarterKind = 'project' | 'automation' | 'front-page';

export interface GalleryStarter {
  readonly id: string;
  readonly level: StarterLevel;
  readonly kind: StarterKind;
  readonly title: string;
  readonly description: string;
  readonly fileCount: number;
}

export interface StartersSource {
  gallery(filter: {
    readonly level: StarterLevel | undefined;
    readonly kind: StarterKind | undefined;
    readonly search: string;
  }): Promise<readonly GalleryStarter[]>;
  start(
    starterId: string,
    name: string,
  ): Promise<
    | { readonly ok: true; readonly projectId: string; readonly files: number }
    | { readonly ok: false; readonly reason: string }
  >;
}

export const StartersContext = createContext<StartersSource | null>(null);

export function useStarters(): StartersSource {
  const source = use(StartersContext);
  if (source === null) throw new Error('useStarters() outside a StartersContext');
  return source;
}
