# Melhorias previstas para o Sentinela Connect

## Connect 3.8.0 · notebook e Termux

- [x] Exibir o estado do supervisor, painel, proteção, alertas e gravadores.
- [x] Recuperar a supervisão do painel quando o serviço de proteção continua ativo e a identidade dos processos é verificável.
- [x] Preparar pacote offline com dependências de produção instaladas do zero.
- [x] Validar no Termux as dependências, o reinício controlado do painel e a atualização de um gravador por vez. Conferir vídeo, áudio e retomada das duas origens.
- [ ] Observar a recuperação automática após uma perda real do supervisor no Android. O teste de falha induzida foi feito apenas no notebook.

## Reconexão por câmera

- [x] Mostrar há quanto tempo a câmera está sem imagem, desde a última captura válida.
- [x] Exibir a contagem regressiva até a próxima tentativa conforme o agendamento real do gravador.
- [x] Registrar a data e a hora de cada queda e retorno, a duração da interrupção e a origem em uso, RTSP ou Yoosee.
- [x] Distinguir câmera indisponível, falha de internet e sessão expirada. Quando faltar evidência, informar que a causa é desconhecida.
- [x] Notificações opcionais pelo ntfy com histórico, fila e relatório diário.
- [ ] Monitoramento externo opcional com Cloudflare Workers para indisponibilidade do aparelho.

Para validar, desligar uma câmera e manter a outra gravando. Conferir horários, tentativas e alertas. Religar, verificar a retomada automática e conferir o próximo bloco no Drive. Repetir com falha da internet e sessão expirada em ambiente de teste. Uma troca de origem sem perda de imagem não deve gerar alerta de queda.
