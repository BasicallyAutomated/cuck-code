/** The policy panel's sentences over the server's facts (the copy holds the words). */
import { formatBytes } from '@cuckcode/ui';
import type { FleetCapabilities, FleetChangeRule, FleetMachinePolicy } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import type { CopyText, useCopy } from '../../../copy/index.ts';
import { hhmm, type Weekday } from '../board/schedule-form.ts';

type T = ReturnType<typeof useCopy>;

export function capabilitiesLine(t: T, capabilities: FleetCapabilities): CopyText {
  return t('fleetPolicy.capabilities.line', {
    os: capabilities.os,
    arch: capabilities.arch,
    cores: formatCount(capabilities.cores),
    memory: formatBytes(capabilities.memoryBytes),
  });
}

export function gpuLine(t: T, capabilities: FleetCapabilities): CopyText {
  return capabilities.gpus.length === 0
    ? t('fleetPolicy.capabilities.noGpu')
    : t('fleetPolicy.capabilities.gpu', {
        gpus: capabilities.gpus
          .map((gpu) => (gpu.vramBytes === null ? gpu.name : `${gpu.name} (${formatBytes(gpu.vramBytes)})`))
          .join(', '),
      });
}

/** Whether the person is at the machine, away, or has not said (idle-only machines). */
export function idleStateText(t: T, machine: FleetMachinePolicy): CopyText {
  if (machine.away === null) return t('fleetPolicy.idle.unknown');
  return machine.away ? t('fleetPolicy.idle.away') : t('fleetPolicy.idle.present');
}

export function ruleText(t: T, rule: FleetChangeRule): CopyText {
  if (rule.window === null) return t('fleetPolicy.rules.ask', { tag: rule.tag });
  return t('fleetPolicy.rules.window', {
    tag: rule.tag,
    days: rule.window.days.map((day) => t(`fleet.board.schedule.weekday.d${String(day) as Weekday}`)).join(' '),
    from: hhmm(rule.window.startMinute),
    to: rule.window.endMinute === 1440 ? '24:00' : hhmm(rule.window.endMinute),
    zone: rule.window.timeZone,
  });
}
