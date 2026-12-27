/** Portuguese: the `fleetPolicy` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const fleetPolicy = {
  title: 'Política de máquinas',
  intro:
    'Marque uma máquina, diga quando a pessoa dela está ausente e veja o que cada máquina informou sobre si mesma. Uma mudança é visualizada antes: nada se move até você aplicar.',
  regionLabel: 'Etiquetas, horários e capacidades das máquinas',
  errorTitle: 'Não foi possível carregar a política de máquinas',
  empty: {
    title: 'Nenhuma máquina para definir uma política',
    description: 'As máquinas aparecem aqui quando se conectam.',
  },
  machine: {
    tags: 'Etiquetas',
    noTags: 'Sem etiquetas',
    edit: 'Editar política',
    editLabel: 'Editar a política de {machine}',
    offline: 'Offline',
    asks: 'Toda ação pede permissão',
    kiosk: 'Não recebe trabalho',
  },
  idle: {
    off: 'Recebe trabalho a qualquer momento',
    only: 'Somente enquanto a pessoa está ausente ({minutes} min sem atividade, tela bloqueada ou fora do horário dela)',
    away: 'Ausente agora',
    present: 'Na máquina agora',
    unknown: 'Sem relatório (conta como na máquina)',
  },
  capabilities: {
    none: 'Esta máquina ainda não informou o que é.',
    line: '{os} · {arch} · {cores} núcleos · {memory}',
    gpu: 'GPU: {gpus}',
    noGpu: 'Nenhuma GPU informada',
  },
  rules: {
    title: 'Regras de mudança',
    none: 'Nenhuma etiqueta tem uma regra.',
    ask: '{tag}: toda ação pede permissão, seja qual for o modo da pessoa.',
    window: '{tag}: mudanças somente {days}, de {from} a {to} ({zone}).',
    edit: 'Editar regras',
    add: 'Adicionar uma regra',
    remove: 'Remover a regra de {tag}',
    dialogTitle: 'Regras de mudança',
    dialogDescription:
      'Uma regra pertence a uma etiqueta. “Toda ação pede permissão” força o modo de perguntar nas máquinas com a etiqueta; “Somente em uma janela” segura o trabalho até a janela abrir.',
    tag: 'Etiqueta',
    requires: 'Regra',
    requiresAsk: 'Toda ação pede permissão',
    requiresWindow: 'Somente em uma janela',
    zone: 'Fuso horário',
    days: 'Dias',
    from: 'De',
    to: 'Até',
    preview: 'Visualizar',
    apply: 'Aplicar',
    saveFailed: 'Não foi possível salvar as regras.',
  },
  dialog: {
    title: 'Política de {machine}',
    description:
      'Visualizar mostra o que se moveria e não aplica nada. Aplicar fica desligado até a visualização corresponder ao que você definiu.',
    knownTags: 'Etiquetas',
    newTag: 'Outra etiqueta',
    newTagHint: 'Palavras em minúsculas, letras, dígitos e hifens; no máximo 8 etiquetas.',
    addTag: 'Adicionar etiqueta',
    kioskNote: 'Um quiosque nunca é alvo: não recebe trabalho até esta etiqueta ser removida.',
    idleOnly: 'Receber trabalho somente enquanto a pessoa está ausente',
    idleMinutes: 'Ausente após (minutos sem atividade)',
    preview: 'Visualizar',
    apply: 'Aplicar',
    saveFailed: 'Não foi possível salvar a política.',
    previewFailed: 'Não foi possível visualizar a mudança.',
  },
  dryRun: {
    title: 'O que se moveria',
    nothing: 'Nada se moveria nem esperaria.',
    notApplied: 'Nada foi aplicado.',
    running: {
      keepsRunning: '{job} em {machine} continua rodando; a máquina não recebe trabalho novo.',
      nowAsks: '{job} em {machine}: a partir de agora toda ação pede permissão.',
      both: '{job} em {machine} continua rodando; a partir de agora toda ação pede permissão.',
    },
    queued: {
      moves: '{job} iria para {to} em vez de {from}.',
      waits: '{job} esperaria: {reason}',
      unblocked: '{job} poderia começar em {to}.',
    },
    anywhere: 'qualquer máquina',
  },
} as const satisfies Translation<Catalog['fleetPolicy']>;
