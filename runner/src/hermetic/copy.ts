/**
 * What a hermetic run says about a breach, in the three shipped languages (A3.29). The test-run report, the CLI and
 * the runner's log print it; the Code tab shows the same words from the structured breach.
 */
import type { BreachKind } from './types.ts';

export type HermeticLocale = 'en' | 'es' | 'pt';

interface Texts {
  readonly kind: Readonly<Record<BreachKind, (target: string) => string>>;
  /** The failed check's name: "hermetic › <test>". */
  readonly check: string;
  readonly unnamed: string;
  readonly summary: (count: number) => string;
  readonly isolation: { readonly namespace: string; readonly env: string };
}

export const HERMETIC_COPY: Readonly<Record<HermeticLocale, Texts>> = {
  en: {
    kind: {
      browser: (t) => `tried to open a browser or an app (${t}); nothing opened`,
      'home-write': (t) => `tried to write to the real home directory (${t})`,
      'home-read': (t) => `tried to read the real home directory (${t}), where credentials live`,
      write: (t) => `tried to write outside the run's folder (${t})`,
      network: (t) => `tried to reach ${t}, a host this run does not declare`,
      socket: (t) => `tried to open a local socket outside the run (${t})`,
    },
    check: 'hermetic',
    unnamed: 'a process of this run (no test could be named)',
    summary: (count) =>
      count === 1
        ? 'This run broke its hermetic rules once.'
        : `This run broke its hermetic rules ${String(count)} times.`,
    isolation: {
      namespace: 'Isolation: a namespace (no route out but the run’s proxy; the real home hidden).',
      env: 'Isolation: the environment and the in-process guards only (this machine cannot make a namespace).',
    },
  },
  es: {
    kind: {
      browser: (t) => `intentó abrir un navegador o una aplicación (${t}); no se abrió nada`,
      'home-write': (t) => `intentó escribir en la carpeta personal real (${t})`,
      'home-read': (t) => `intentó leer la carpeta personal real (${t}), donde están las credenciales`,
      write: (t) => `intentó escribir fuera de la carpeta de la ejecución (${t})`,
      network: (t) => `intentó conectar con ${t}, un host que esta ejecución no declara`,
      socket: (t) => `intentó abrir un socket local fuera de la ejecución (${t})`,
    },
    check: 'hermético',
    unnamed: 'un proceso de esta ejecución (no se pudo nombrar ninguna prueba)',
    summary: (count) =>
      count === 1
        ? 'Esta ejecución incumplió sus reglas herméticas una vez.'
        : `Esta ejecución incumplió sus reglas herméticas ${String(count)} veces.`,
    isolation: {
      namespace:
        'Aislamiento: un espacio de nombres (ninguna salida salvo el proxy de la ejecución; la carpeta personal real oculta).',
      env: 'Aislamiento: solo el entorno y las protecciones internas (esta máquina no puede crear un espacio de nombres).',
    },
  },
  pt: {
    kind: {
      browser: (t) => `tentou abrir um navegador ou um aplicativo (${t}); nada foi aberto`,
      'home-write': (t) => `tentou escrever na pasta pessoal real (${t})`,
      'home-read': (t) => `tentou ler a pasta pessoal real (${t}), onde ficam as credenciais`,
      write: (t) => `tentou escrever fora da pasta da execução (${t})`,
      network: (t) => `tentou acessar ${t}, um host que esta execução não declara`,
      socket: (t) => `tentou abrir um socket local fora da execução (${t})`,
    },
    check: 'hermético',
    unnamed: 'um processo desta execução (nenhum teste pôde ser identificado)',
    summary: (count) =>
      count === 1
        ? 'Esta execução violou suas regras herméticas uma vez.'
        : `Esta execução violou suas regras herméticas ${String(count)} vezes.`,
    isolation: {
      namespace: 'Isolamento: um namespace (nenhuma saída além do proxy da execução; a pasta pessoal real oculta).',
      env: 'Isolamento: apenas o ambiente e as proteções internas (esta máquina não consegue criar um namespace).',
    },
  },
};
