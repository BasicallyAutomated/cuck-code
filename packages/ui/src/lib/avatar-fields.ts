/** An `AvatarSpec`'s optional fields as Avatar props (absent stays absent): CardHeader and the collaboration kit. */
import type { AvatarProps, AvatarSpec } from '../types.ts';

export function avatarFields(spec: Omit<AvatarSpec, 'label'>): Pick<AvatarProps, 'initials' | 'icon' | 'src'> {
  return {
    ...(spec.initials === undefined ? {} : { initials: spec.initials }),
    ...(spec.icon === undefined ? {} : { icon: spec.icon }),
    ...(spec.src === undefined ? {} : { src: spec.src }),
  };
}
