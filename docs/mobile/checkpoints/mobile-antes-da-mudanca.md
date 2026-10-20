# Mobile — checkpoint antes da mudança

Checkpoint solicitado em 20/10/2026, antes de uma mudança experimental ainda não definida.

- Tag local: `mobile-antes-da-mudanca`.
- Branch de origem: `codex/auditoria-integral-talkito`.
- Branch para o experimento: `codex/mobile-experimento`.
- Inclui o cliente Expo em `mobile/`, os contratos em `packages/`, a API/backend compartilhados, migrações, testes e fontes/configuração do monorepo necessárias para reconstruir o projeto.
- O estado local do mobile ainda estava sem versionamento antes deste checkpoint. As alterações de código acumuladas no projeto são preservadas nesta referência; não foram implementadas mudanças funcionais para criar o checkpoint.
- Estado de distribuição conferido no Play Console: teste fechado Auditoria mobile com build 30, teste interno com build 25, sem distribuição pública em produção. Há apenas um app, `com.talkito.app`.
- Backend da última rodada: `dpl_CtnWJgzqP3SEpWXZ7vRa8qYj7HUg`, alias `https://talkito-mu.vercel.app`. O commit não publica nem reverte este deployment.
- A criação do commit, da tag e da branch é exclusivamente local. Sem push, deploy, publicação no Play ou alteração de registros de usuários.

## Limites do checkpoint

Credenciais, arquivos `.env` locais, chaves de assinatura, backups de contas, bancos de dados, dependências instaladas, builds e diretórios nativos gerados não integram o commit. Os arquivos locais existentes continuam preservados no disco. Dados de usuários não são restaurados por uma tag de código.

As evidências extensas de QA, arquivos temporários e arquivos alheios ao projeto continuam no diretório de trabalho, fora deste commit. As referências resumidas da rodada 12 acompanham o checkpoint. A validação anterior foi de 2.072 testes, além de tipos, lint focado, build e emulador; não se trata de uma nova execução dessa suíte no momento do commit.

Para retomar o código preservado sem mexer na branch de experimento, crie outra branch a partir da tag:

```sh
git switch -c codex/mobile-retomada mobile-antes-da-mudanca
```

Antes de executar essa troca, confira alterações locais para não misturar trabalho posterior ao checkpoint. Qualquer futura alteração de banco deve ter sua própria estratégia de migração e preservação de dados.
