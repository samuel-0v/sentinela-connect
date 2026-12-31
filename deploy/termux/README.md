# Sentinela Connect no Termux

Este caminho suporta Android ARM64 com Termux e câmeras RTSP acessíveis pela
rede local. Ele não exige os módulos privados Yoosee e não inclui garantia de
execução contínua: Android pode suspender processos por bateria ou memória.

## Instalação reproduzível

Instale Termux de uma origem confiável, mantenha o checkout em `$HOME` do Termux
(não em armazenamento compartilhado) e execute:

```bash
pkg update
pkg install git
git clone https://github.com/samuel-0v/sentinela-connect.git
cd sentinela-connect
bash install-termux.sh
```

O instalador instala somente dependências ausentes (`nodejs-lts`, Python, FFmpeg
e runit), executa `npm ci`, chama o Vite diretamente para o cliente e transpila
os arquivos TypeScript de servidor um a um com `typescript.transpileModule`.
No Android não é feita a checagem completa de tipos do projeto. Depois cria a
supervisão do painel e registra o script do Termux:Boot.
Para uma simulação sem instalar pacotes ou iniciar serviços:

```bash
SENTINELA_INSTALL_DRY_RUN=1 bash install-termux.sh
```

Para validar em uma pasta nova, sem `data/` nem `node_modules/`, use o modo
isolado. Ele exige que Node/npm, FFmpeg e as demais dependências já estejam
instalados, usa um cache separado, não chama `pkg`, não inicia serviços e não
instala o Termux:Boot:

```bash
bash install-termux.sh --isolated
```

O teste manual do servidor usa uma porta descartável:

```bash
PORT=18765 SENTINELA_TERMUX=1 node src/server.js
# Em outra sessão do Termux
curl http://127.0.0.1:18765/api/health
```

O painel fica em http://127.0.0.1:8765/setup. Crie a senha local, configure uma
fonte RTSP e, depois de salvar, use **Iniciar gravação** na tela Câmeras. O
assistente usa `admin`, porta `554` e `/onvif1` quando esses campos ficam vazios.

## Operação

Para iniciar ou verificar o painel manualmente:

```bash
sh ~/sentinela-connect/deploy/termux/start.sh
cd ~/sentinela-connect
SENTINELA_TERMUX=1 node scripts/recorders.js status
```

O instalador registra `~/.termux/boot/50-sentinela`.
Instale o Termux:Boot da mesma origem do Termux, abra-o uma vez e permita que o
Termux funcione em segundo plano. O script usa `termux-wake-lock`; monitore
bateria e temperatura e execute `termux-wake-unlock` quando encerrar a captura.

O runit supervisiona o painel e os gravadores em `data/services/`. Para verificar
o supervisor:

```bash
sv status "$HOME/sentinela-connect/data/services/web"
sv status "$HOME/sentinela-connect/data/services/guard"
```

## Transmissão compartilhada

O instalador padrão mantém esse modo desligado. Consulte o
[guia de WebRTC e HLS](../../SHARED-HLS.md) para configurar o painel e os
gravadores do runit. HLS pode funcionar sem go2rtc. Para WebRTC, providencie
um executável compatível com Android ARM64 em `bin/go2rtc` e valide a
conectividade local antes de habilitar outras câmeras.

## Drive e dados

O OAuth do Drive é configurado pelo assistente com um projeto próprio. Consulte
[GOOGLE-DRIVE.md](../../GOOGLE-DRIVE.md). Tokens, senhas, perfis e vídeos ficam
em `data/`, com permissões restritas; não mova essa pasta para armazenamento
compartilhado nem publique seus arquivos.

## Limitações

- A instalação pública oferece RTSP local, painel, gravação e envio ao Drive.
- Não há HTTPS/LAN público configurado por padrão, IP fixo, domínio ou túnel.
  O endereço `127.0.0.1` é intencional; não presuma que o painel seja acessível
  de outro aparelho.
- Yoosee, relay e descoberta proprietária só funcionam se os componentes privados
  forem adicionados manualmente; eles não são baixados pelo instalador.
- A retenção do Drive é escolhida no assistente (`Nunca excluir`, 7, 15, 30, 60
  ou 90 dias). `Nunca excluir` é o padrão de novas instalações; exclusões são
  permanentes para arquivos antigos do app na conta escolhida.
- O Android pode interromper processos em segundo plano. Para gravação importante,
  mantenha o aparelho alimentado, exclua o app das otimizações de bateria e
  confirme periodicamente o estado com `sv`.

## Monitor de alertas

A instalação normal registra o serviço independente `alerts` no runit. O modo
`--isolated` não inicia serviços. Confira o estado com
`sv status "$HOME/sentinela-connect/data/services/alerts"`.
Para assinar o tópico e testar o recebimento, consulte
[Notificações no celular](../../README.md#notificações-no-celular).
O monitor não abre transmissões nem controla os gravadores.

### Recuperação de blocos com vídeo inválido

O monitor trabalha mesmo com as notificações externas desativadas. Após duas
rejeições do gravador, ele aguarda pelo menos 90 segundos após o fim do bloco
de dez minutos, um segmento mais recente em outro bloco e arquivos estáveis
há pelo menos um minuto. O FFprobe confere os pacotes de vídeo. Uma falha
operacional na leitura adia a análise sem mover os arquivos.

Os segmentos confirmados como ilegíveis ou sem vídeo ficam em
`quarantine/unplayable/` na pasta de dados da câmera, junto com um registro
JSON do bloco em UTC. Esses originais ficam disponíveis para revisão manual
e não expiram com os segmentos enviados. Acompanhe o espaço livre.

O gravador envia os trechos restantes no ciclo normal. O monitor aguarda
o comprovante em `uploaded.json` para encerrar o incidente. Se nenhum vídeo
for aproveitável, o alerta de corrupção permanece aberto para revisão.
O déficit é a diferença entre 600 segundos e a soma das durações válidas,
limitada a zero no mínimo. Lacunas de conexão, sobreposições e diferenças
no relógio da câmera podem afetar essa estimativa.

### Atualização incremental do painel e dos alertas

No notebook, execute na raiz do Connect com as dependências instaladas.

```sh
bash deploy/termux/package-panel.sh
node --import tsx scripts/test-panel-package.ts
```

O pacote em `data/sentinela-panel-3.7.4.tar.gz` contém somente `dist/`,
`src/server.js` e `alerts.py`. A verificação usa uma pasta temporária, a demonstração
em loopback e as dependências do notebook. O arquivo SHA-256 ao lado do
pacote permite conferir a transferência. Esses comandos não instalam nada.

Desde a 3.7.4, o painel usa `@fastify/send` diretamente para servir os
arquivos da interface. A versão testada foi 4.2.1. O pacote incremental
não substitui `node_modules`. Antes de ativá-lo, confirme que o módulo é
resolvido a partir do diretório do servidor e valide o painel em separado.
Para reproduzir a árvore auditada, prepare uma cópia isolada de
`package.json` e `package-lock.json` com `npm ci --omit=dev --ignore-scripts`.
Não execute `npm ci` sobre os módulos usados pelos gravadores em funcionamento.
Mantenha as dependências anteriores disponíveis para reversão.

Antes da atualização, confira a versão do Node, os módulos já instalados,
os arquivos auxiliares Python, o go2rtc e o comando do serviço web no aparelho.
O pacote pressupõe uma instalação funcional com `node src/server.js`.
Verifique o checksum, extraia em uma pasta separada e valide com
`node --check`. Confirme qual caminho o serviço de alertas usa para `alerts.py`.
Guarde uma cópia privada do servidor, da interface, do monitor e do estado
anterior de alertas. Substitua apenas o código desses três componentes e
reinicie somente os serviços web e alerts.
O ao vivo pode desconectar durante a troca. Preserve `data/`, os serviços
dos gravadores e as contas existentes. Confira o acesso, a continuidade
dos minutos gravados e a reprodução. Em caso de falha, restaure os três
componentes anteriores e reinicie somente web e alerts. Antes de voltar ao
monitor antigo, verifique se há avisos de bateria pendentes na fila, pois ele
não reconhece esses eventos.

### Bateria do gravador

O monitor usa o comando `termux-battery-status` do pacote `termux-api`.
Confira se o complemento [Termux:API](https://github.com/termux/termux-api)
é compatível com a assinatura do Termux instalado. Valide o comando antes
da ativação. Se a leitura falhar, o painel indica **Sem leitura**. Nunca
interpreta um sensor indisponível como bateria vazia.

Em **Alertas → Preferências**, a entrega pelo ntfy deve estar habilitada.
Os avisos de bateria baixa e da noite têm controles independentes. Fora
da tomada, os níveis de 20% e 10% geram um aviso por faixa. Conectar a
alimentação ou alcançar 25% rearma o aviso. A primeira leitura válida
entre 21h e 21h59 de Brasília determina o aviso da noite. O limite inicial
é 50%, ajustável de 20% a 100%. Caso um alerta de bateria baixa seja
emitido na mesma leitura, ele tem prioridade e evita uma segunda mensagem.

Após uma hora fora da tomada e queda de pelo menos três pontos percentuais,
o monitor usa até três horas contínuas de consumo para estimar a carga às
7h. Uma projeção inferior a 10% também gera o aviso noturno. Uma recarga,
um aumento de carga ou uma lacuna superior a cinco minutos reinicia a amostra.
É uma estimativa sensível a mudanças no uso das câmeras e da rede.

### Histórico e novos eventos da versão 3.5

O monitor salva leituras por até 24 horas em `data/alerts/battery-history.json`.
O painel mostra a queda líquida em pontos percentuais nos períodos observados
fora da tomada. Não soma intervalos sem amostras por mais de seis minutos.
A autonomia usa a taxa recente até 0% e depende do uso futuro. O aviso das
21h continua considerando uma reserva de 10%. Não há preenchimento retroativo.

Cada opção pode ser desligada em **Alertas → Preferências**. Em configurações
antigas, os novos eventos seguem ligados por padrão e respeitam a chave geral
de entrega pelo ntfy.

- A temperatura de 45 °C ou mais por um minuto abre um alerta, encerrado
  quando a leitura volta a 42 °C ou menos. São limites definidos no aplicativo.
- A troca de alimentação gera um aviso. Após cinco minutos fora da tomada,
  o monitor compara a perda de alimentação com o estado do Wi-Fi e a
  produção de novos arquivos das câmeras. Veja os critérios abaixo.
- Uma queda de pelo menos três pontos de carga na tomada em uma janela
  de 10 a 15 minutos sinaliza descarga. Uma carga estável não dispara o aviso.
- Após fechar um novo segmento, o monitor compara seu horário inicial com
  o do arquivo anterior. Mais de 70 segundos entre inícios sugere uma lacuna
  após o minuto previsto. O histórico mostra o intervalo estimado. Pausas
  observadas reiniciam a comparação. Um aviso de desconexão já aberto evita
  um segundo envio sobre a mesma interrupção. A análise usa os registros
  do gravador, sem decodificar vídeos ou verificar se cada quadro existe.

Sem internet, a entrega depende da recuperação da conexão. Um gravador
desligado não consegue emitir alertas por conta própria.


### Alimentação e Wi-Fi sem chip

O monitor consulta o estado local da interface Wi-Fi e a presença de IPv4.
Guarda apenas o estado e os horários, sem nome ou endereço da rede.
Quando o gravador perde alimentação e o Wi-Fi cai em até dois minutos
antes ou depois, a interrupção de duas câmeras ativas na mesma janela
reforça a hipótese de falta de energia. O monitor espera pelo menos dois
minutos sem segmentos e ignora câmeras pausadas. Se Wi-Fi e gravações
seguirem ativos, o alerta recomenda conferir o cabo ou o carregador.
Quando faltam sinais, a causa fica indeterminada.

Sem internet, a fila persiste no aparelho. Ao detectar a volta da alimentação,
o monitor substitui o aviso de interrupção ainda pendente por um resumo
com início, retorno e duração aproximada. Interrupções menores que cinco
minutos usam apenas o aviso de troca do carregador, se habilitado. A volta
do Wi-Fi antecipa uma tentativa de entrega. O ntfy depende da internet
para receber mensagens. O tempo sem alimentação pode diferir da duração
da falta de energia ou da indisponibilidade da rede.
