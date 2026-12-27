/** Portuguese: the `personalize` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const personalize = {
  themes: {
    label: 'Tema',
    description: 'Cada tema tem versão clara e escura. Sua escolha acima decide qual você vê.',
    names: {
      default: '{appName}',
      dusk: 'Crepúsculo',
      highContrast: 'Alto contraste',
    },
    descriptions: {
      default: 'As cores com que o {appName} foi criado.',
      dusk: 'Uma luz mais quente e suave.',
      highContrast: 'Tintas e bordas mais fortes e um anel de foco mais grosso.',
    },
  },
  namingStyle: {
    label: 'Estilo de nomes',
    description:
      'As palavras que o {appName} usa para as próprias coisas. Os dois nomes de cada comando sempre funcionam.',
    cuck: 'Cuck',
    standard: 'Padrão',
    preview: 'Você verá {agent}, {subagents} e {killSwitch}.',
    languageOnly: 'Este idioma só tem palavras simples, então mostra Padrão.',
  },
  accessibility: {
    title: 'Acessibilidade',
    description: 'Deixe o {appName} mais fácil de ver, ler e usar. As alterações aparecem na hora.',
    motion: {
      label: 'Reduzir movimento',
      description: 'Interrompe as animações de deslizamento e as que se repetem.',
      system: 'Sistema',
      reduce: 'Reduzir',
      full: 'Completo',
      systemReduces: 'Seu dispositivo pede menos movimento, então ele é reduzido.',
      systemPlays: 'Seu dispositivo não pede menos movimento.',
    },
    contrast: {
      label: 'Alto contraste',
      description:
        'Texto e bordas mais escuros sobre fundos mais claros (o inverso no modo escuro), em todos os temas.',
      system: 'Sistema',
      more: 'Ativado',
      standard: 'Desativado',
      systemMore: 'Seu dispositivo pede mais contraste, então está ativado.',
      systemStandard: 'Seu dispositivo não pede mais contraste.',
    },
    textSize: {
      label: 'Tamanho do texto',
      description: 'As páginas se reorganizam para se adaptar, além do tamanho de texto do seu navegador.',
      steps: {
        default: 'Padrão',
        large: 'Grande',
        larger: 'Maior',
        largest: 'O maior',
      },
    },
    font: {
      label: 'Fonte de leitura',
      description: 'Uma tipografia desenhada para distinguir facilmente letras parecidas. É baixada ao ativá-la.',
    },
    underlineLinks: {
      label: 'Sublinhar os links',
      description: 'Todos os links ganham uma linha clara embaixo, para que nunca dependam da cor.',
    },
    focusEmphasis: {
      label: 'Anel de foco mais forte',
      description: 'Um contorno mais grosso ao redor do que estiver com o teclado.',
    },
  },
  sync: {
    failed: 'Suas preferências de exibição não foram salvas na sua conta',
    failedDescription:
      'Elas continuam valendo neste dispositivo. Tentaremos de novo na próxima vez que você mudar uma.',
  },
} as const satisfies Translation<Catalog['personalize']>;
