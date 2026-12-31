# Movimento no Sentinela TV

O servidor compartilha as travas com o painel web. A TV deve usar a sessão HTTPS do painel e a mesma origem, com JSON. A versão 1.8.0 do Sentinela TV permite no WebView os dois caminhos de movimento abaixo para POST na origem do painel.

1. Consultar GET `/api/cameras`. O objeto `ptz` de cada câmera indica `provider`, `endpoint`, `ready` e `cooldownMs`. Ocultar o controle quando o objeto for nulo ou ausente. Desabilitar quando `ready` for falso, o vídeo estiver pausado ou a câmera não estiver selecionada. A disponibilidade indica a rota habilitada, sem garantir resposta do motor.
2. Usar só a câmera selecionada em vídeo ao vivo. Em modo de movimento explícito, um toque físico gera um POST. Ignorar repetições de tecla, bloquear até a soltura e impedir que o mesmo evento também mude de câmera. Não enfileirar comandos.
3. Enviar `camera` igual ao identificador da câmera, `direction` entre `left`, `right`, `up`, `down` e `id` como UUID v4 minúsculo novo por toque. Aceitar apenas os caminhos pré-definidos a seguir.

| Provedor | POST | Nível |
| --- | --- | --- |
| onvif | `/api/ptz` | `level` opcional, `fine`, `normal` ou `wide` (padrão) |
| yoosee | `/api/ptz/player` | Omitir `level` |

4. Aguardar o fim da requisição e o intervalo `cooldownMs` em milissegundos. Para Yoosee, prever até 19 segundos de resposta do serviço, portanto usar limite de pelo menos 22 segundos no cliente de movimento. O cliente de movimento da versão 1.8.0 usa 24 segundos.
5. HTTP 200 indica resposta da câmera. HTTP 202 com `unconfirmed` indica envio sem confirmação completa. Nenhum dos dois comprova deslocamento físico. Em 401 solicitar login, em 409 atualizar as câmeras, em 429 descartar o toque. Em erro ou ausência de resposta, aguardar o intervalo e conferir a imagem. Nunca repetir automaticamente nem tentar o outro protocolo.
