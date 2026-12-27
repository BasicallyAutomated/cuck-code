/** Portuguese: the `chatSurface` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const chatSurface = {
  view: {
    filter: 'Escolher o que este chat mostra',
    title: 'Mostrar nos chats',
    group: 'Mostrar',
    kind: {
      mine: 'Suas mensagens',
      replies: 'Respostas',
      thinking: 'Raciocínio',
      tools: 'Chamadas de ferramentas',
      work: 'Edições, comandos e subagentes',
    },
    note: 'O que espera por você sempre aparece. Vale para todos os chats neste dispositivo.',
    showAll: 'Mostrar tudo',
    jumpToMine: 'Ir para sua última mensagem',
  },
  message: {
    actions: 'Ações da mensagem',
    fork: 'Bifurcar a partir daqui',
    resend: 'Reenviar sem alterações',
    resendRunning: {
      title: 'Parar e enviar isto de novo?',
      description:
        'O agente ainda está trabalhando. Ele para, o chat volta para antes desta mensagem e ela é enviada de novo.',
      confirm: 'Parar e reenviar',
    },
    resendFrom: {
      title: 'Voltar para antes desta mensagem?',
      description:
        'Esta mensagem e tudo o que vem depois saem do chat, e então suas palavras são enviadas no lugar dela. Esses turnos alteraram arquivos: escolha se os arquivos também voltam.',
      confirm: 'Enviar',
    },
    you: 'Você',
    agent: 'Agente',
    systemNote: 'Nota do supervisor (não é a sua mensagem)',
    loopNote: 'Cuck Code: {note}',
    testsFollowed: 'Testes atualizados para seguir seu pedido: {file} — {was} → {now}',
    interruptedByRestart:
      'Interrompido: o aplicativo foi reiniciado (por uma atualização) enquanto esta resposta rodava. Envie uma mensagem para continuar.',
    turnFailed: 'O agente parou com um erro: {reason}',
    retry: 'Tentar de novo',
  },
  rewind: {
    action: 'Voltar para antes deste turno',
    title: 'Voltar para antes deste turno?',
    description: 'Escolha o que volta a ser como era antes deste turno.',
    whileRunning: 'A resposta em andamento é interrompida primeiro.',
    choices: 'O que voltar',
    conversation: 'Só a conversa',
    conversationHelp: 'Este turno e todos os seguintes saem do chat. Seus arquivos ficam como estão.',
    both: 'A conversa e os arquivos',
    bothHelp: 'O chat volta, e os arquivos voltam a ser como eram antes deste turno.',
    files: 'Só os arquivos',
    filesHelp: 'Os arquivos voltam a ser como eram antes deste turno. O chat fica como está.',
    noCheckpoint: 'Indisponível: este turno não guardou uma cópia dos arquivos para onde voltar.',
    confirm: 'Voltar',
  },
} as const satisfies Translation<Catalog['chatSurface']>;
