/** Portuguese: the `errors` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const errors = {
  title: 'Algo deu errado',
  retry: 'Tentar novamente',
  details: 'Detalhes',
  requestId: 'ID da solicitação: {requestId}',
  code: {
    network: 'Parece que você está off-line. Verifique sua conexão e tente novamente.',
    timeout: 'A solicitação demorou demais. Tente novamente.',
    unauthorized: 'Sua sessão expirou. Entre novamente.',
    forbidden: 'Você não tem acesso a isto.',
    not_found: 'Este item não foi encontrado.',
    conflict: 'Isto mudou em outro lugar. Recarregue e tente novamente.',
    rate_limited: 'Muitas solicitações. Aguarde um momento e tente novamente.',
    validation: 'Parte das informações não é válida.',
    server: 'O servidor teve um problema. Tente novamente.',
    unavailable: 'O serviço está temporariamente indisponível.',
    stream_interrupted: 'A resposta foi interrompida.',
    cancelled: 'A solicitação foi cancelada.',
    unknown: 'Ocorreu um erro inesperado.',
    limit_reached: 'Você atingiu o limite do seu plano. Faça upgrade do plano para continuar.',
    quota_exceeded: 'Não há espaço para mais. Exclua algo primeiro e tente novamente.',
    reauth_required: 'Confirme que é você para continuar.',
    signed_out: 'Sua sessão no servidor onde isto trabalha foi encerrada. Entre de novo para continuar.',
    certificate_changed:
      'O servidor apresentou um certificado diferente, então nada foi enviado. Verifique a nova impressão digital.',
    engine_unreachable: 'O motor do app não está respondendo. Verifique se ele está em execução e tente de novo.',
    model_unavailable:
      'O modelo que você escolheu não conseguiu responder, e nenhum outro foi usado no lugar dele. Escolha outro modelo e toque em Tentar de novo.',
    spend_paused:
      'O gasto com IA está pausado para a sua organização (o disjuntor de gastos disparou). Um administrador pode retomá-lo na aba Gastos, ou escolha um modelo local para este chat.',
    session_in_terminal: 'Este chat está aberto no terminal. Encerre a sessão do terminal para conversar aqui.',
    reply_running: 'Uma resposta ainda está sendo escrita aqui. Espere terminar, ou pare-a, e tente novamente.',
    ssh_host_key_changed:
      'A máquina apresentou uma chave de host diferente da fixada, então ela não foi considerada confiável.',
    ssh_auth_failed: 'A máquina recusou a chave. Coloque a chave pública no authorized_keys da conta.',
    ssh_credential_refused:
      'Não foi possível ler a chave privada. Verifique se é uma chave OpenSSH e a frase secreta dela.',
    ssh_unreachable: 'Não foi possível alcançar a máquina nesse host e porta.',
    ssh_timeout: 'A máquina não respondeu a tempo.',
    ssh_no_sftp: 'A máquina não oferece SFTP, que as ferramentas de arquivos do agente precisam.',
    ssh_not_posix: 'A máquina não tem um shell POSIX (máquinas Windows não são compatíveis).',
    ssh_no_folder: 'A pasta não está na máquina, ou a conta dela não consegue abri-la.',
  },
} as const satisfies Translation<Catalog['errors']>;
