# Sentinela Connect

Gravador local e painel web para câmeras RTSP, com envio de blocos ao Google
Drive. A instalação pública não exige Yoosee, relay privado ou pacote
Android privado.

## Requisitos e instalação

### Linux

Linux com Node.js 22.12 ou mais recente, npm, FFmpeg (`ffmpeg` e `ffprobe`), Git
e Python 3. O instalador usa `apt`, `dnf` ou `pacman` quando disponíveis e pode
instalar dependências com `sudo`.

```bash
git clone https://github.com/samuel-0v/sentinela-connect.git
cd sentinela-connect
bash install.sh
```

O instalador executa `npm ci`, compila o cliente e habilita o painel como serviço
de usuário do systemd quando essa sessão estiver disponível. Depois abra
http://127.0.0.1:8765/setup. Para instalar sem criar serviços, use
`bash install.sh --no-service`; para testar sem alterações, use
`SENTINELA_INSTALL_DRY_RUN=1 bash install.sh --dry-run`.

Sem systemd, inicie manualmente:

```bash
npm ci
npm run build
PORT=8765 npm start
```

### Termux (Android ARM64)

Instale o Termux de uma fonte confiável, mantenha o projeto no armazenamento
privado do Termux e tenha espaço para os vídeos. No Termux:

```bash
pkg update
pkg install git
git clone https://github.com/samuel-0v/sentinela-connect.git
cd sentinela-connect
bash install-termux.sh
```

O instalador instala Node.js, Python, FFmpeg e runit, compila o cliente e cria a
supervisão local. Abra http://127.0.0.1:8765/setup. Para simular sem instalar
pacotes nem iniciar serviços, use `SENTINELA_INSTALL_DRY_RUN=1 bash install-termux.sh`.
O início após reinicialização depende do Termux:Boot instalado pela mesma origem
do Termux; abra-o uma vez e permita execução em segundo plano.

No Android, o instalador usa Vite diretamente e transpila cada arquivo TypeScript
do servidor com `typescript.transpileModule`, sem a checagem completa de tipos do
projeto. Ele instala apenas dependências ausentes e executa `npm ci`. Para uma
validação isolada em pasta nova, sem `data/` ou `node_modules/`, use
`bash install-termux.sh --isolated`: esse modo exige as
dependências já presentes, usa cache separado, não chama `pkg`, não inicia serviços
nem registra o Termux:Boot. Para testar manualmente:

```bash
PORT=18765 SENTINELA_TERMUX=1 node src/server.js
# Em outra sessão do Termux
curl http://127.0.0.1:18765/api/health
```

## Primeiro acesso e operação

1. Crie a senha local (mínimo de 10 caracteres).
2. No assistente, escolha as fontes de vídeo. Yoosee é opcional; RTSP funciona
   independentemente dele.
3. Autorize o Google Drive com um OAuth próprio e escolha a pasta de destino;
   essa etapa é obrigatória para concluir o assistente. Veja [GOOGLE-DRIVE.md](GOOGLE-DRIVE.md).
4. Escolha a retenção: `Nunca excluir`, 7, 15, 30, 60 ou 90 dias. A exclusão é
   permanente para arquivos antigos do app na conta escolhida.
5. Em **Câmeras**, configure o RTSP com IP privado, senha e, se necessário,
   usuário, porta e caminho. Os padrões são `admin`, `554` e `/onvif1`; teste
   vídeo e áudio antes de salvar.
6. Salve, abra **Câmeras** e use **Iniciar gravação**. Salvar a configuração não
   inicia captura automaticamente.

O painel local fica em http://127.0.0.1:8765. Use **Pausar todas** para interromper
captura e envios; arquivos pendentes permanecem na fila. **Iniciar com o sistema**
é uma preferência separada por câmera.

## Transmissão ao vivo compartilhada

O modo experimental permite que vários espectadores assistam à mesma câmera
sem abrir outra conexão com a fonte. O painel usa um conversor por câmera e
qualidade. Com WebRTC habilitado, o navegador tenta a conexão de baixa
latência e recorre ao HLS se ela falhar.

Esse modo vem desligado. Ele requer gravação ativa e configuração conjunta
do painel e dos gravadores. O WebRTC também requer o binário opcional
`bin/go2rtc`. Consulte o [guia de configuração, testes e reversão](SHARED-HLS.md)
antes de alterar os serviços. Os testes com mídia sintética dispensam câmeras
e credenciais do Drive.

## Como os arquivos são tratados

O gravador mantém segmentos de aproximadamente um minuto, sem recodificar o vídeo
RTSP, e agrupa dez minutos em um bloco MKV para o Drive. O áudio é normalizado
para AAC mono a 48 kHz. A reprodução no navegador prepara MP4 sob demanda.

Segmentos locais confirmados no Drive são mantidos por cerca de uma hora. Em
falha de rede, ficam na fila; a captura pausa quando a fila local atinge o limite
de segurança. A retenção do Drive é a opção escolhida no assistente; `Nunca
excluir` desativa a exclusão automática.

## Comandos úteis

```bash
npm run recorders:status
npm run recorders:pause
systemctl --user status camera-app-web.service camera-app-recorder.service
journalctl --user -u camera-app-recorder.service -f
systemctl --user try-restart camera-app-web.service camera-app-recorder.service
```

Para desenvolvimento, `npm run dev:client` inicia o Vite e `npm run dev` inicia o
servidor. `npm run demo` usa dados fictícios na porta 8767; `npm run trial` isola
uma configuração de teste. Não use esses modos para gravar dados reais.

## Limitações públicas

- O acesso padrão escuta apenas em `127.0.0.1`; não há domínio, túnel ou HTTPS
  público pronto.
- RTSP exige câmera acessível na rede local e credenciais corretas. O teste não
  descobre automaticamente câmeras genéricas.
- Yoosee, relay remoto e descoberta proprietária são opcionais e dependem de
  arquivos que não acompanham este repositório.
- Termux depende de permissões de bateria, rede e execução em segundo plano do
  aparelho; não é uma garantia de disponibilidade 24/7.
- As configurações e tokens ficam em `data/`; proteja essa pasta e faça backup
  separado. Não publique JSON OAuth, senhas ou vídeos.

Consulte [segurança](SECURITY.md), [Termux](deploy/termux/README.md) e
[roadmap](ROADMAP.md).

## Notificações no celular

O monitor verifica os gravadores a cada 15 segundos e mantém os 100 incidentes
mais recentes no painel. A entrega pelo ntfy começa desativada.

1. Abra **Notificações** no painel autenticado do Sentinela Connect.
2. Copie o tópico. No aplicativo ntfy do aparelho que receberá os avisos,
   toque em **+**, mantenha o servidor `ntfy.sh` e cole o nome do tópico.
3. Autorize notificações no aparelho. No painel, clique em **Enviar teste**.
4. Depois de confirmar o recebimento, ative a entrega e salve as preferências.

O tópico é aleatório e público. Quem souber o nome pode ler e publicar mensagens.
Não compartilhe o tópico, capturas de tela com o nome revelado ou a pasta
`data/alerts/`. Os avisos externos usam identificadores genéricos. O histórico
no painel mostra os nomes configurados.

O primeiro aviso de queda ocorre após dois minutos sem um novo segmento fechado,
por padrão. Ao voltar a gravar, o monitor informa a recuperação. O lembrete por
hora é opcional. A pausa manual suspende a detecção de queda. O monitor verifica
também blocos pendentes 20 minutos após o fechamento do intervalo, autorizações
recusadas com indicação explícita, gravações preservadas para revisão, intervenções
do supervisor do Termux e espaço livre abaixo de 10 GiB.

O resumo das 08h considera o dia anterior no fuso configurado, por padrão
America/Sao_Paulo. A disponibilidade é estimada somente no período monitorado.
O volume enviado aparece quando todos os envios do dia têm tamanho registrado.
Falhas de entrega entram numa fila local limitada a 100 avisos. Desativar a
entrega limpa a fila. O monitor local não consegue avisar enquanto o aparelho
estiver desligado ou totalmente sem internet.

No Linux, confira `systemctl --user status sentinela-alerts.service`. Sem systemd,
o monitor depende de informações dos gravadores que podem estar indisponíveis.
No Termux, use `sv status "$HOME/sentinela-connect/data/services/alerts"`.
Os testes usam uma entrega simulada e dados temporários. Para executá-los,
rode `python3 -B deploy/termux/test_alerts.py` e `npm test`.

### Demonstração do painel 3.8 · Beiral Luz

O símbolo com uma casa verde e o texto “Local” identificam o Connect. A marca,
os ícones e as fontes ficam em `client/public/assets/beiral/`. O painel e o
player compartilham esses recursos sem buscar arquivos no site público.
A preferência de tema continua salva no navegador. Na tela Minha casa,
expanda Histórico da bateria para consultar carga e temperatura.

Após `npm run build`, execute `npm run demo:panel` e abra
[127.0.0.1:8767](http://127.0.0.1:8767/). A conta inicial de demonstração usa
`admin` como usuário e senha. Não insira credenciais reais. A simulação tem
diretório e sessão próprios em relação ao assistente de configuração.
Os dados de armazenamento, memória e gravação são fictícios. O controle dos
gravadores permanece bloqueado e os vídeos não passam pelo Drive.

Para as prévias, coloque apenas material fictício em
`data/panel-demo/fixtures/` com os nomes `patio.webp`, `entardecer.webp` e
`demonstracao.mp4`. As duas câmeras de teste usam o mesmo clipe de exemplo.
Essa pasta é local e fica fora do Git.

Em operação normal, a página inicial consulta os estados das câmeras a cada
dez segundos. As prévias vêm de segmentos locais recentes com pelo menos dez
segundos sem escrita. O servidor processa uma câmera de cada vez e reaproveita
a imagem por um minuto. A prévia mostra a hora de início do segmento em Brasília.
O tempo de atividade exibido corresponde ao processo do painel.

### Ao vivo no painel 3.1

Em **Ao vivo**, escolha a qualidade e toque em **Iniciar ao vivo**.
A grade abre até duas câmeras, lado a lado no notebook e empilhadas no
celular em pé. Toque em uma imagem para ampliá-la com a outra em miniatura.
No modo PiP, toque na miniatura para trocar a principal e na imagem maior
para voltar à grade. A troca mantém as duas conexões abertas. O modo **Uma**
libera a segunda conexão. O som começa desligado e acompanha a seleção.

Use **Mover** na câmera principal quando houver suporte a movimento. Na
demonstração, o movimento é simulado no navegador e a segunda câmera usa o
mesmo clipe em preto e branco. Encerrar a exibição não para a gravação.

### Gravações no painel 3.2

Em **Gravações**, selecione **Drive** ou **Última hora**. O player lê o MKV
original por partes, usando a sessão do Connect. A última hora mostra arquivos
locais com pelo menos dez segundos sem escrita. Se a hora atravessar a
meia-noite, use **Ontem** para ver a parte anterior.

Use **Ir** ou arraste a linha do tempo para buscar um horário. As ações permitem
salvar uma foto, marcar um horário, recortar ou baixar o original. O recorte
no navegador aceita até 30 minutos em até quatro blocos do Drive ou 31 arquivos
locais. O início pode voltar ao quadro-chave anterior. Favoritos e posições
salvas ficam no navegador e são apagados ao sair da conta. Se o navegador
não reproduzir o original, escolha **Usar player de compatibilidade**.

Na demonstração local, coloque também dois exemplos fictícios em
`data/panel-demo/fixtures/`, um `minute.mkv` de 60 segundos e um `drive.mkv`
de dez minutos. O painel repete esses arquivos para simular os horários
sem acessar o Drive ou as câmeras.

### Alertas no painel 3.3

Em **Alertas**, o histórico prioriza incidentes em andamento. Filtre por
estado e câmera. Quando o nome identifica uma única câmera, **Ao vivo**
abre a câmera selecionada e **Gravação** procura o início do incidente.
O painel consulta a última hora local para incidentes recentes e o Drive
para os anteriores, quando configurado. A existência de um alerta não
garante que haja vídeo naquele segundo, especialmente em uma desconexão.

O painel consulta o monitor a cada 15 segundos e sinaliza dados desatualizados.
**Preferências** reúne a entrega pelo ntfy, os horários e os tipos de evento.
Na demonstração os eventos são fictícios, as mudanças só valem enquanto
a tela está aberta e o teste de entrega não envia mensagens.

### Ajustes e câmeras no painel 3.4

Em **Ajustes**, abra **Gerenciar câmeras**. Selecione a câmera para ver o modo
de conexão, a atividade e os envios. Alterar o modo, reconectar, mudar o
início automático e interromper a gravação exigem confirmação. A ação
**Pausar todas** fica no fim da página. Se a consulta das câmeras falhar,
os controles de alteração ficam desativados até a próxima atualização.

Em `npm run demo:panel` as ações de câmera ficam em memória até reiniciar
a demonstração. A senha de demonstração é fixa. Use apenas dados fictícios.
Para preparar o pacote incremental, consulte [Termux](deploy/termux/README.md).

### Bateria na versão 3.4.1

O painel inicial mostra a bateria do gravador Android, a alimentação, o
horário da leitura e o consumo estimado. Em **Alertas → Preferências**,
configure o limite das 21h e os avisos de bateria baixa. Consulte os
[requisitos e critérios no Termux](deploy/termux/README.md#bateria-do-gravador).

### Painel local 3.5

No início do painel, toque no gráfico para consultar a carga ou a temperatura
das últimas 24 horas. A seção do gravador mostra o consumo fora da tomada e
a autonomia estimada. Em **Alertas → Preferências**, selecione os avisos de
energia, temperatura e lacunas nas gravações. Consulte os [critérios do
monitor](deploy/termux/README.md#histórico-e-novos-eventos-da-versão-35).

### Connect Local 3.8.0 no notebook

Para simular uma câmera indisponível no painel, execute `npm run build` e
`SENTINELA_DEMO_OUTAGE=1 PORT=8770 npm run demo:panel`. A segunda câmera
alterna entre falha e recuperação a cada minuto. Em **Início** expanda
**Serviços do gravador**. Em **Câmeras** consulte **Interrupções de vídeo**.

O gravador observa o avanço dos quadros do FFmpeg, sem decodificar o vídeo
novamente. Guarda até 30 interrupções por câmera em `connection.json` privado,
com horário de Brasília na interface. Após 45 s sem avanço, conta a partir
da última imagem ou do início da tentativa se ainda não houve imagem.
O marcador de atividade em disco é atualizado a cada 15 s durante a captura
regular. Uma interrupção abrupta do processo pode reduzir a precisão do horário.
A contagem usa o prazo agendado pelo gravador. A origem atual aparece na
miniatura. Sem evidência suficiente a causa permanece desconhecida.

No Termux, o guard aguarda pelo menos 30 s sem supervisor. Verifica os processos,
os bloqueios do runit e a pausa do serviço antes de supervisionar só o painel.
Um painel órfão só recebe SIGTERM após duas verificações de identidade, incluindo
o vínculo com seu logger. Se o runsv ainda está ativo ou a situação é ambígua,
a recuperação aguarda. Isso depende do próprio guard estar rodando.
O arquivo `data/web-recovery.disabled` suspende novas tentativas de recuperação.
O recurso não reinicia o Termux inteiro se o Android o encerrar.

#### Preparação e reversão da manutenção

1. No notebook execute `bash deploy/termux/package-maintenance.sh` com o cache npm
   preenchido. Valide com `node --import tsx scripts/test-panel-package.ts --maintenance`.
   O pacote incremental de painel sozinho não atualiza os gravadores.
2. Após autorização, conferir SHA-256 e espaço livre, extrair em pasta privada
   separada no aparelho e validar Node, FFmpeg, runit e a demonstração local.
   Preservar a instalação anterior, inclusive as dependências, para reversão.
3. Suspender a recuperação durante a manutenção. Trocar código e dependências
   por diretório preparado, preservando configurações, perfis, segredos, arquivos
   de mídia e serviços locais. Verificar primeiro o painel e depois o guard.
4. Ativar um gravador por vez após fechar o segmento, conferindo novos blocos,
   áudio, origem e vídeo ao vivo antes de prosseguir. Pode haver uma breve lacuna
   por câmera. Reativar a recuperação e verificar os serviços. Se falhar,
   restaurar código e dependências anteriores e reiniciar só os serviços afetados.

### Connect Local 3.7.5 no notebook

Use a demonstração em `http://127.0.0.1:8767/`. Em um navegador compatível,
escolha **Instalar Connect** no login ou em Ajustes. O navegador decide se
oferece a instalação ou apenas um atalho. O aplicativo abre em Minha casa
quando há sessão válida. A tela de acesso continua obrigatória sem sessão.

A exceção de segurança para loopback só vale no próprio aparelho.
O acesso por IP da rede exige HTTPS confiável no navegador. Não ignore
avisos de certificado. Mudar IP, porta ou protocolo muda a origem.
Não há descoberta automática, migração de sessão ou cache de gravações.
O service worker não escreve no Cache Storage e só oferece uma tela de
indisponibilidade em caso de falha de rede nas páginas principais.

Em Ao vivo, a lupa da barra inferior controla a câmera selecionada.
Toque para alternar entre 1×, 2×, 3× e 4× ou aproxime a
imagem com dois dedos. Arraste para mudar o enquadramento. Com foco na
imagem, use +, −, 0 e as setas. O zoom digital atua só na visualização.

A partir da 3.7.1, falhas de rede na verificação de acesso permitem tentar
novamente na mesma tela. Só a resposta de sessão ausente abre o login
para um painel configurado. Com sessão aberta, o Connect verifica a versão
da interface ao voltar ao primeiro plano, recuperar a rede e a cada 30 minutos
em primeiro plano. O aviso **Recarregar painel** aguarda um toque para evitar
interromper a reprodução. Salve edições pendentes antes de recarregar.

Em **Ajustes → Instalar Connect** ou **Connect instalado**, a versão 3.7.2
mostra a conexão, a ativação do serviço do app e a disponibilidade da
instalação. O diagnóstico usa apenas recursos locais do navegador.
Um contexto seguro não comprova por si só a confiança no certificado.
Quando o navegador bloqueia a página antes de abri-la, o diagnóstico
não pode ser executado. Não ignore avisos de certificado.
A opção **Verificar novamente** repete o registro do serviço sem sair
da tela. A ausência de convite automático não comprova incompatibilidade.

Na 3.7.3, **O endereço mudou?** explica como recuperar o acesso em Ajustes
e na tela de indisponibilidade. Em navegações principais controladas pelo
service worker, após 10 segundos sem resposta aparece a ajuda local.
Esse limite não se aplica às APIs, às gravações nem ao vídeo ao vivo.
O aplicativo não procura dispositivos, não aceita um endereço alternativo
e não transfere credenciais. Confirme o novo endereço no gravador e teste
a nova instalação antes de remover a antiga. Se só a porta mudar, a origem
muda, mas os cookies podem continuar disponíveis no mesmo host.

Com a demonstração em funcionamento na porta 8767, execute
`node scripts/test-connect-address.mjs` para validar a troca entre dois
hosts de loopback em perfil temporário do Chromium.
