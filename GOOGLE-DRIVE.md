# Configurar o Google Drive com seu próprio OAuth

O Sentinela Connect usa a conta Google escolhida no assistente para criar e enviar
arquivos na pasta configurada. Se o computador não tiver credenciais OAuth locais,
prepare um projeto próprio no Google Cloud e envie ao assistente o JSON de um cliente
OAuth **Desktop**. Não compartilhe esse arquivo publicamente.

## Passo a passo

1. Abra o [Google Cloud Console](https://console.cloud.google.com/) e crie ou selecione
   um projeto seu.
2. Ative a [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. Em **Google Auth Platform**, configure a tela de consentimento (nome do app,
   e-mail de suporte e público). Para um app em teste, adicione sua conta como usuário
   de teste. O Google descreve essa configuração no guia oficial de
   [tela de consentimento e escopos](https://developers.google.com/workspace/guides/configure-oauth-consent).
4. Em **Clientes**, crie um cliente com tipo de aplicativo **Desktop app** e baixe o
   JSON. Se o assistente pedir o arquivo, selecione esse JSON **antes** de clicar em
   “Entrar com Google”, no campo “Credenciais do aplicativo Google Desktop (.json)”.
   O procedimento é o mesmo do
   [quickstart oficial do Drive para Node.js](https://developers.google.com/workspace/drive/api/quickstart/nodejs).
5. Volte ao Sentinela, escolha “Entrar com Google” e conclua o consentimento na
   janela do Google. A senha da conta não passa pelo Sentinela.

O Sentinela solicita o escopo `https://www.googleapis.com/auth/drive.file`.
Consulte a [referência oficial de escopos do Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
antes de publicar o projeto. O OAuth usa consentimento explícito e tokens; a visão
geral oficial do fluxo está em [OAuth 2.0 para aplicações web](https://developers.google.com/identity/protocols/oauth2/web-server).

Em **Externo / Testando**, o Google pode expirar o refresh token após 7 dias para
apps de teste que usam escopos não básicos. Isso exige autorizar a conta novamente
no assistente. Para uso contínuo, configure o app como **Em produção** e siga os
requisitos de consentimento e verificação do Google; consulte a documentação
oficial sobre [expiração de refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration).

Se o Google mostrar “app não verificado”, isso normalmente ocorre em projetos em
teste ou com escopos sensíveis. Mantenha a conta como usuário de teste durante a
configuração doméstica; para distribuição pública, siga o processo de verificação
do Google.
