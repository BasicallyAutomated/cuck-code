/**
 * The workbench module — one AI-management surface (assistants, prompts, memory, evals, traces…) that a feature
 * CONTRIBUTES through its manifest (`workbench: [...]`, src/app/features/manifest.ts) and the app PLACES where
 * config/workbench.ts says: a section of the Lab, a view on its owner's page, its own tab, a settings section, an
 * admin console section, or nowhere ('off'). The module never knows where it is shown: it is a lazy Panel plus the
 * metadata every host needs (title, icon, group, commands). Recipe: docs/recipes/add-a-workbench-module.md.
 *
 * Light on purpose (types and one identity helper): manifests are part of the entry chunk.
 */
import type { ComponentType } from 'react';
import type { WorkbenchModuleId, WorkbenchPlacement } from '../../../config/workbench.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { IconName } from '@cuckcode/ui/internal/Icon/names.ts';
import type { FeaturePrefetch } from '../features/manifest.ts';
import type { WorkbenchGroupId } from './groups.ts';

export type { WorkbenchModuleId, WorkbenchPlacement } from '../../../config/workbench.ts';

/** Where a module shows once resolved ('off' modules are not resolved at all). */
export type PlacedWhere = Exclude<WorkbenchPlacement, 'off'>;

/** What a module's Panel is told: where it is shown (a panel may tighten itself in a settings section). */
export interface WorkbenchPanelProps {
  readonly placement: PlacedWhere;
}

/** `() => import('./views/X.tsx').then((m) => ({ Panel: m.X }))`: the module's code, loaded when it is shown. */
export type WorkbenchPanelModule = () => Promise<{ readonly Panel: ComponentType<WorkbenchPanelProps> }>;

/**
 * A palette entry that opens the module wherever it lives (the app resolves the path from its placement), with
 * `params` set on arrival (`{ new: '' }` opens the module's "new" dialog).
 */
export interface WorkbenchCommand {
  /** Unique across features: prefix it with the owner's id (`agents.newRun`). */
  readonly id: string;
  readonly titleKey: PlainCopyKey;
  readonly icon: IconName;
  readonly keywordsKey?: PlainCopyKey;
  /** Search params the module reads on arrival (its own: one of `params`). */
  readonly params?: Readonly<Record<string, string>>;
}

/**
 * SLOT (filled by Wave 6U, the AI tool and permission layer): an AI tool the module offers the assistant, by its
 * name in the tool registry. Declaring one changes nothing yet; 6U wires it.
 */
export interface WorkbenchAiTool {
  /** The tool's registry name (`memory.search`). */
  readonly name: string;
  readonly titleKey: PlainCopyKey;
}

/**
 * SLOT (filled by Wave 6U): a permission atom guarding part of the module (`memory.forget`), granted to roles. The
 * Lab as a whole is guarded by the organisation permission `lab.access`; atoms refine it per module.
 */
export interface WorkbenchPermissionAtom {
  /** `<module>.<action>`. */
  readonly id: `${WorkbenchModuleId}.${string}`;
  readonly titleKey: PlainCopyKey;
  readonly descriptionKey: PlainCopyKey;
}

export interface WorkbenchModule {
  /** Its key in config/workbench.ts (where it is placed), its URL segment and its `?view=` value. */
  readonly id: WorkbenchModuleId;
  /** Its name in every host (the Lab's navigation, its tab, its settings section). Start-up catalog: `<id>.manifest.ts`. */
  readonly titleKey: PlainCopyKey;
  /** One line under its name in the Lab's section list on phones. Start-up catalog too. */
  readonly descriptionKey: PlainCopyKey;
  readonly icon: IconName;
  /** Its group in the Lab's navigation (src/app/workbench/groups.ts). */
  readonly group: WorkbenchGroupId;
  /** The panel, lazily (its own chunk). `defineFeature` loads the owner's catalog with it. */
  readonly load: WorkbenchPanelModule;
  /**
   * The search params the module keeps its own state in (detail overlays, a "new" flag). They travel with it when
   * an old address redirects; none may be a host's (`view`, `section`, `settings`): tests/unit/workbench checks.
   */
  readonly params?: readonly string[];
  /** Palette entries that open the module (paths resolved from its placement). */
  readonly commands?: readonly WorkbenchCommand[];
  /** Warms its primary query when someone shows intent to open it as a tab (see FeaturePrefetch). */
  readonly prefetch?: FeaturePrefetch;
  /** As a promoted tab: its compact bottom-bar priority (FeatureNav.navPriority). Default 1 (the "More" sheet). */
  readonly navPriority?: number;
  /** Old `?view=` values on its owner's page that mean this module (a renamed view): they redirect to it. */
  readonly legacyViews?: readonly string[];
  /** Only in dev and e2e builds (`__DEV_SURFACES__`). */
  readonly devOnly?: boolean;
  /** Help articles about it (help/<id>.md names), like a manifest's `help`. */
  readonly help?: readonly string[];
  /** SLOT for 6U: the AI tools it offers. */
  readonly aiTools?: readonly WorkbenchAiTool[];
  /** SLOT for 6U: its permission atoms. */
  readonly permissions?: readonly WorkbenchPermissionAtom[];
}

/** Type-checks a module (keeps its literal id). */
export function defineModule(module: WorkbenchModule): WorkbenchModule {
  return module;
}
