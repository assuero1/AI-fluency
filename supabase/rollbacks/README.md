# Rollbacks manuais de migrations

Este diretório contém scripts `NNNN_nome.down.sql` pareados 1:1 com migrations
que precisam de remoção explícita. Eles não são executados automaticamente pelo
Supabase CLI. Cada down deve usar transação, assinaturas qualificadas,
`IF EXISTS`, ordem de dependências e nunca `CASCADE`.

## 0015 — words page v2

`0015_words_page_v2.down.sql` remove somente a RPC, os cinco helpers e os sete
índices exclusivos de `0015_words_page_v2.sql`. Ele preserva tabelas, schemas,
dados, `current_user_id`, `unaccent`, `pg_trgm` e qualquer objeto de migrations
anteriores. Antes de aplicar o UP pela primeira vez, confirme que esses 13
nomes não pertencem a uma instalação preexistente; se pertencerem, interrompa a
aplicação e não use este down sobre eles.

`DROP FUNCTION` remove junto a ACL/grants da função eliminada; não existe grant
residual separado. A ordem do script elimina primeiro a RPC e o índice de busca,
antes dos helpers dos quais dependem.

Em banco local ou QA isolado e autorizado, valide primeiro o destino e execute:

```sh
psql "$QA_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/rollbacks/0015_words_page_v2.down.sql
```

Execute o comando somente depois de confirmar que 0015 foi aplicada nesse
mesmo banco. `IF EXISTS` permite repetir o down após uma execução concluída sem
falha por objeto ausente. Não executar contra produção sem um procedimento de
mudança aprovado.

O `rollback;` no fim de `supabase/tests/0015_words_page_v2.sql` tem outra
finalidade: ele descarta apenas as fixtures temporárias do pgTAP. Esse teste não
desfaz a migration. O down explícito acima usa `begin`/`commit` e remove os
objetos de schema de 0015.
