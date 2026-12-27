/** Portuguese: the `lifecycle` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const lifecycle = {
  status: {
    updateRequired: {
      title: 'Atualize o {appName} para continuar',
      description: 'Esta versão ({version}) não é mais compatível. Instale a versão mais recente para continuar.',
      action: 'Obter a atualização',
      retry: 'Verificar novamente',
    },
    maintenance: {
      title: 'Em manutenção',
      description: 'O {appName} está sendo atualizado. Algumas coisas podem não funcionar até terminar.',
      descriptionUntil:
        'O {appName} está sendo atualizado. Algumas coisas podem não funcionar até terminar, por volta de {time}.',
    },
    degraded: {
      title: 'Algumas coisas estão lentas agora',
      description: 'Estamos investigando. Seu trabalho está seguro.',
    },
    details: 'Página de status',
  },
  update: {
    ready: 'A versão {version} está pronta',
    restart: 'Reiniciar',
    settings: {
      title: 'Atualizações',
      channel: 'Canal de atualizações',
      channelDescription: 'O Beta recebe as novas versões primeiro. Elas podem ser menos estáveis.',
      stable: 'Estável',
      beta: 'Beta',
      notHere: 'Esta versão do {appName} é atualizada para você.',
    },
  },
} as const satisfies Translation<Catalog['lifecycle']>;
