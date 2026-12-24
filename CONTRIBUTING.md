# Contribuindo

Abra uma issue para mudanças grandes e um pull request pequeno e verificável.
Não envie credenciais, tokens, vídeos, dados de execução ou módulos privados.

Antes do pull request, execute:

```bash
npm ci
npm run build
npm test
```

Mudanças em instaladores devem continuar funcionando com `--dry-run` e sem
systemd, Yoosee ou acesso a dados pessoais.
O workflow de CI é fornecido como `scripts/ci.yml.example` porque este checkout
não habilita workflows automaticamente. Para habilitá-lo, copie manualmente
esse arquivo para `.github/workflows/ci.yml` em uma conta com permissão de
manutenção do repositório e revise as permissões antes do primeiro push.
