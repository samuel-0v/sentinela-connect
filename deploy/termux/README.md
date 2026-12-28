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
