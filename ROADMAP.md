# Melhorias previstas para o Sentinela Connect

## Reconexão por câmera

- [ ] Mostrar há quanto tempo a câmera está sem imagem, desde a última captura válida.
- [ ] Exibir a contagem regressiva até a próxima tentativa conforme o agendamento real do gravador.
- [ ] Registrar a data e a hora de cada queda e retorno, a duração da interrupção e a origem em uso, RTSP ou Yoosee.
- [ ] Distinguir câmera indisponível, falha de internet e sessão expirada. Quando faltar evidência, informar que a causa é desconhecida.
- [x] Notificações opcionais pelo ntfy com histórico, fila e relatório diário.
- [ ] Monitoramento externo opcional com Cloudflare Workers para indisponibilidade do aparelho.

Para validar, desligar uma câmera e manter a outra gravando. Conferir horários, tentativas e alertas. Religar, verificar a retomada automática e conferir o próximo bloco no Drive. Repetir com falha da internet e sessão expirada em ambiente de teste. Uma troca de origem sem perda de imagem não deve gerar alerta de queda.
