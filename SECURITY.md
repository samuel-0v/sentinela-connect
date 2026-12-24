# Segurança do Sentinela Connect

## Antes de compartilhar

- Revise `git diff --cached --stat` e `git diff --cached` localmente. Evite `git add -f`. O arquivo de exclusões restringe os caminhos aceitos, mas não detecta segredos colados em código.
- Mantenha fora do Git a pasta `data/`, inclusive ambientes de teste, gravações, chaves do Yoosee, JSON do Google, sessões, certificados e pacotes de instalação. O pacote Android inclui material privado.
- Faça uma instalação limpa com `npm ci`, rode `npm audit`, `npm test` e `npm run build`. A auditoria npm cobre dependências JavaScript conhecidas. Revise separadamente o sistema, Python, FFmpeg, go2rtc e módulos privados.
- Se uma credencial for publicada, revogue-a no provedor e substitua-a. Remover o arquivo do último commit não elimina cópias anteriores.

## Operação

Crie uma senha exclusiva no primeiro acesso e substitua senhas padrão em instalações anteriores, inclusive no teste com contas reais. Use dados fictícios na demonstração. A credencial HTTPS da rede é independente.

Mantenha o painel HTTP no endereço de loopback. No Termux, use HTTPS apenas na rede privada confiável, confira o certificado no aparelho e evite redirecionar portas no roteador. A restrição de sub-rede não substitui a autenticação.

O usuário do serviço pode ler os tokens e senhas necessários à gravação. No Android, a sessão Yoosee é armazenada sem criptografia adicional. O endereço RTSP com credenciais pode aparecer nos argumentos do FFmpeg. Use uma conta de sistema dedicada, proteja backups e o aparelho e oculte dados pessoais ao compartilhar diagnósticos.
