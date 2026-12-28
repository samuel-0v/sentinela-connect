# WebRTC e HLS compartilhados

O modo compartilhado é experimental e vem desligado. A visualização usa
a fonte aberta pelo gravador. Uma câmera com a gravação pausada não terá
transmissão ao vivo nesse modo. **Ativar o compartilhamento mantém os
envios normais ao Drive.** Para testar sem Drive, use os testes sintéticos.

## Configuração

| Variável | Onde definir | Efeito |
| --- | --- | --- |
| `SENTINELA_SHARED_HLS=1` | Painel e todos os gravadores | Publica o fluxo local e habilita HLS compartilhado |
| `SENTINELA_SHARED_RTC=1` | Somente painel | Adiciona WebRTC às câmeras selecionadas |
| `SENTINELA_SHARED_RTC_CAMERAS=sala` | Somente painel | Lista de IDs internos separados por vírgula. O padrão é `sala` e uma lista vazia desabilita WebRTC |

1. Faça backup dos scripts e da versão instalada. Confira no FFmpeg os
   muxadores tee, fifo, segment, mpegts e hls, o filtro de bitstream setts
   e o encoder libx264. WebRTC requer também libopus e go2rtc com os módulos
   api, mpeg e webrtc. O binário não acompanha o repositório.
2. Em uma janela de manutenção, use a mesma versão no painel e nos gravadores.
   Configure primeiro o HLS nos dois lados e reinicie os serviços afetados.
   O reinício de um gravador pode deixar uma lacuna. Confira se os segmentos
   continuam fechando e se o painel reproduz o HLS.
3. Para acrescentar WebRTC, defina as duas variáveis RTC apenas no painel.
   Use o ID interno da câmera, disponível em `/api/cameras` após login.
   Reinicie somente o painel quando não houver espectadores e recarregue
   a página. Confira o indicador de protocolo, o áudio e os contadores.
   Comece por uma câmera e amplie a lista após verificar a carga.

No systemd, defina as variáveis com `Environment=` na seção `[Service]`
dos arquivos de substituição das unidades de usuário. No Termux, use
`export` antes do comando que executa o Node em `data/services/web/run`
e em cada `data/services/rec-<id>/run` conforme a tabela. Ao adicionar
uma câmera, confira a configuração do novo serviço de gravação.

## Testes sintéticos

Com as dependências instaladas, o teste de HLS usa FFmpeg e ffprobe.

```sh
node --import tsx --test src/shared-live.test.ts
```

O teste de integração WebRTC usa Linux, FFmpeg com libx265, libx264 e
libopus, ffprobe, Chromium do Playwright e `bin/go2rtc` (testado com 1.11.0).
Em Linux x86-64, os dois primeiros comandos abaixo instalam o binário
com verificação de SHA-256 e o navegador. Pule essas etapas se já estiverem
disponíveis. Execute na raiz do repositório após `npm ci`.

~~~sh
bash scripts/install-go2rtc.sh
npx playwright install chromium
npm run build && node --import tsx scripts/test-shared-rtc.ts
~~~

O teste gera HEVC e AAC em diretório temporário. Não inicia serviços,
não lê credenciais e não envia dados ao Drive. Abre 1, 3 e 5 páginas no
Chromium, verifica áudio decodificado e as duas qualidades, inspeciona HLS
e MKV com ffprobe, revoga uma sessão com a aba aberta e simula falhas
separadas no áudio Opus e no vídeo para verificar a troca
automática no painel compilado. A API do painel é simulada no Playwright.
O campo `first` mede em ms da oferta (incluindo a criação do peer) até
o vídeo ter dados para o primeiro quadro. O campo `delay` estima a idade
do quadro por um contador visual de 10 fps desde o lançamento da fonte.
Inclui a inicialização do processo e tem resolução de 100 ms. O teste não
mede câmera física, rede Wi-Fi, sincronismo perceptual ou carga no Android.

## Distribuição e rede

O gravador mantém a entrada RTSP ou Yoosee e usa o muxador tee do FFmpeg.
A saída principal continua em Matroska. Uma segunda saída MPEG-TS passa
por uma fila limitada com descarte em sobrecarga e segue por um descritor
local até um socket Unix no diretório privado de dados. Esse caminho consome
algum processamento mesmo sem espectadores.

Cada sessão autenticada recebe um identificador próprio. O último encerramento
explícito inicia um prazo de 30 segundos para desligar o conversor. Sem
encerramento explícito, o painel também aguarda a expiração da sessão por
inatividade. O contador indica sessões, que podem incluir várias abas da
mesma pessoa.

Há uma leitura do socket e uma codificação H.264 por câmera e qualidade.
O HLS conserva AAC e segmentos de dois segundos. O primeiro espectador
WebRTC inicia um segundo FFmpeg que copia H.264 e converte apenas o áudio
para Opus. Essa conversão é compartilhada por qualidade e termina quando
a última sessão WebRTC daquela saída é encerrada ou expira, mesmo com HLS ativo.

O go2rtc 1.11.0 não oferece encerramento individual de consumidores pela
rota HTTP usada aqui. Cada sessão WebRTC tem seu próprio processo go2rtc
e fila limitada. Assim o servidor pode interromper a mídia mesmo se a aba
continuar aberta. Isso aumenta o consumo de memória por espectador.
O painel limita a dez sessões WebRTC simultâneas no total, contando ofertas
pendentes. Acima disso o navegador tenta HLS. A API privada
usa autenticação em loopback. O navegador troca SDP pelas rotas autenticadas
do painel. ICE usa uma porta dinâmica TCP/UDP no endereço privado configurado
para o painel ou 127.0.0.1 no notebook, sem STUN ou TURN externos.
Se a negociação falhar ou a reprodução cair, o player tenta HLS da mesma
qualidade. A recuperação pode aguardar quatro segmentos. Uma nova tentativa
de WebRTC requer encerrar e iniciar a visualização.

## Ensaio isolado no Android

Um aparelho Android reproduziu um MKV sintético HEVC 1080p a 10 fps com AAC em tempo
real pelo tee e socket temporários. As ofertas passaram por SSH e a mídia
por ICE/UDP na rede local até cinco páginas do Chromium no mesmo notebook.
O painel HTTPS de produção e as câmeras reais ficaram fora do ensaio.

Na primeira rodada longa, o atraso chegou a 1,46 s. Com o relógio Opus
baseado nas amostras a 48 kHz, a rodada final de 40 s com cinco páginas
em 640 px teve 40 medições de 755 a 883 ms. Houve cinco pacotes de áudio
perdidos no primeiro peer. O primeiro quadro levou 1,33 s a frio e entre
811 e 863 ms para os quatro participantes seguintes. O FFmpeg e o go2rtc
somaram até 142 MiB de RSS nas amostras dessa qualidade. Uma segunda
qualidade abriu outro par de processos e a saída de todos liberou ambos.
O HLS continuou gerando segmentos. A troca automática foi testada no notebook.

Em go2rtc 1.11.0 use `app.modules` e desative explicitamente o listener
RTSP em cada gateway. Verifique os logs em ambiente isolado.
No Android testado, a tentativa de consultar a versão com `-version`
iniciou os listeners padrão. Evite esse comando no aparelho.

## Reversão

Para voltar ao HLS compartilhado, remova `SENTINELA_SHARED_RTC` e reinicie
somente o painel. Para desativar também o HLS compartilhado, retire
`SENTINELA_SHARED_HLS` do painel e de todos os gravadores na mesma janela
de manutenção. Reinicie os serviços e confira a gravação. Não combine um
painel legado com gravadores compartilhados.

## Sincronização e falhas

Em falhas, o conversor tenta reabrir o socket local. Nunca usa as credenciais
da câmera como alternativa. Uma interrupção longa pode exigir reiniciar a
reprodução no navegador.

O modo experimental usa um relógio de áudio baseado nas amostras AAC para
RTSP. Ao reiniciar o filtro de áudio, o FFmpeg não deve preencher com silêncio
todo o intervalo desde o início do fluxo. O relógio de vídeo corrige tempos
repetidos ou regressivos sem comprimir lacunas. Foi testado em HEVC sem
quadros B. Verifique a compatibilidade antes de usar outras fontes.

O painel espera quatro segmentos de dois segundos e mantém uma margem maior
para suportar a chegada irregular dos dados. Isso aumenta o atraso inicial.
Se a saída MPEG-TS falhar, a gravação continua. Se a saída de gravação falhar,
o gravador fecha o canal do painel e tenta a mesma fonte sem distribuição.
Depois de uma reconexão natural, a distribuição volta a ser tentada. O limite
de tempo para fechamento de segmentos continua protegendo contra travamentos.
Uma falha persistente de armazenamento exige intervenção.


## Conferência do pacote Termux

O instalador público compila os módulos de `src` com
`node scripts/build-termux.mjs`. Tanto o painel quanto o gravador devem
importar `shared-live.js`. O módulo `shared-rtc.js` deve estar no mesmo
diretório. Em instalações antigas com `shared-panel.js`, confira os imports
de `live.js` antes de atualizar. Copiar somente `shared-live.js` pode deixar
o painel usando a implementação antiga. Faça a atualização em pasta
separada e valide antes de trocar os serviços.
