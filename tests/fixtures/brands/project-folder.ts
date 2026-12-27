/**
 * The project data folder of a brand that is NOT the default one (the second brand every project-folder test runs
 * under, so nothing can pass by naming the default brand's folder). The default brand's own is `projectFolderOf(brand.app)`.
 */
import { projectFolderOf } from '../../../brand/derive.ts';
import { brand as fixtureBrand } from './rebrand.ts';

export const FIXTURE_FOLDER: string = projectFolderOf(fixtureBrand.app);
