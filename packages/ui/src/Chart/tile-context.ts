import { createContext, use } from 'react';

/** The id of the enclosing Tile's title, so a chart's data table is named by it. */
export const TileTitleContext = createContext<string | undefined>(undefined);

export const useTileTitleId = (): string | undefined => use(TileTitleContext);
