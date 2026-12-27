/**
 * The warm-starts verify's mutants (scripts/verify/warm-starts.ts), one per claim, each weakening exactly that claim:
 *
 *   NeverHitWarm          the cache is never read: every sandbox starts from its base image
 *   keyIgnoringManifests  the warm key leaves the manifests out: a changed requirements.txt keeps the old image
 *   blindDevcontainer     an imported devcontainer is never read
 *   bridgeBuild           the warm build gets a plain bridge network and no proxy variables: a direct path out
 */
import { NO_DEVCONTAINER } from '../../../runner/src/warm/devcontainer.ts';
import { runBuild, type BuildDeps, type BuildOutcome, type BuildPlan } from '../../../runner/src/warm/build.ts';
import { warmKey, type WarmInputs } from '../../../runner/src/warm/key.ts';
import { WarmStarts, type WarmChoice } from '../../../runner/src/warm/warm.ts';

export class NeverHitWarm extends WarmStarts {
  override async choose(input: Parameters<WarmStarts['choose']>[0]): Promise<WarmChoice> {
    const choice = await super.choose(input);
    return { ...choice, imageRef: input.profileBase, hit: 'base', build: true };
  }
}

export const keyIgnoringManifests = (inputs: WarmInputs): string => warmKey({ ...inputs, manifests: {} });

export const blindDevcontainer = () => Promise.resolve(NO_DEVCONTAINER);

export const bridgeBuild = (deps: BuildDeps, plan: BuildPlan): Promise<BuildOutcome> =>
  runBuild(deps, { ...plan, network: { kind: 'egress', name: 'bridge', env: [] } });
