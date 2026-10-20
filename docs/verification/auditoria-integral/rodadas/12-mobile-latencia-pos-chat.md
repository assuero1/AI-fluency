# Rodada 12 — Latência e custo ao concluir o chat

Implementação, deploy, verificação no emulador Android e limpeza dos dados de teste concluídos. Sem acesso nem alteração às contas pessoais nesta rodada. Testes com identidade `mobile-round12-*`, textos sintéticos e limpeza ao concluir.

## O que mudou

- Usos conhecidos são preparados deterministicamente e enviados em lotes atômicos de até 200 palavras ao banco, em vez de uma chamada por palavra. A função nova usa a função durável existente, com o mesmo usuário autenticado e RLS; nenhuma migração de dados ou alteração de histórico.
- Um uso já confirmado só evita nova gravação se o registro durável contiver todas as ocorrências, contagens, grafias e limites de data. Um sentido previamente atribuído é preservado.
- Extrações redundantes de tokens foram removidas do caminho de contagem de palavras conhecidas.
- O resumo pedagógico começa enquanto os usos são confirmados; resultados e conclusão só são gravados após a confirmação. Os totais são lidos depois dos créditos.
- Descoberta de palavras novas e confirmação idempotente dos usos conhecidos também podem ocorrer juntas; o fluxo legado de significados mantém sua ordem original.
- Chamadas novas usam identificadores curtos somente no transporte, contextos idênticos compartilhados quando compensa, instruções específicas para grafias novas e lotes limitados por quantidade e tamanho. As identidades originais são recuperadas e validadas antes de persistir.
- A verificação independente de grafia/acentuação/tradução continua obrigatória; respostas incertas ou identidades inválidas não são liberadas para salvar. O celular mantém a triagem local já existente. Nenhuma nova dependência/modelo nem aumento de memória/concorrência da Vercel.

## Medições

| Cenário | Antes | Depois | Interpretação |
| --- | --- | --- | --- |
| POST de encerramento, 16 palavras conhecidas, mediana de 3 execuções por versão | 10.711 ms | 6.586 ms | 38,5% menos tempo no pedido de encerramento |
| POST de candidatos sem palavras novas, mediana dos mesmos ensaios | 5.389 ms | 4.104 ms | 23,8% menos tempo; sem IA lexical |
| Tokens totais, análise de 16 grafias novas, mediana de 3 pares | 21.585 | 15.175 | 29,7% menos tokens, incluindo moderação de saída capturada |
| Requisições ao provedor no cenário acima | 16 | 10 | Menos chamadas, mantendo revisão independente |
| Tempo apenas do provedor no cenário acima | 4.789 ms | 5.765 ms | **Não confirmou aceleração dessa etapa**; houve oscilação de provedor/revisão. Economia de tokens não implica menor latência em toda conversa. |
| Caso de acentos/grafia, 1 par | 4.629 tokens | 3.790 tokens | 18,1% menos tokens; corazon/esta rejeitadas no contexto, mañana/comeré liberadas |

A medição de encerramento é HTTP, sem a consulta inicial de conquistas do celular, navegação/renderização, GET do resumo ou descoberta de palavras novas. Antes e depois foram executados em sequência, com uma conta sintética; amostra pequena e descritiva, sem promessa de percentuais para todos os usuários. Medição do provedor usa processos novos, banco proibido e o mesmo modelo/routing; o cache do provedor não foi controlado. Custo reportado da OpenRouter caiu de US$ 0,002571998 para US$ 0,001879466 no total dos três ensaios de 16 palavras; essa informação exclui moderação quando o fornecedor não retorna custo em dólares e não representa a fatura total da IA.

Os seis encerramentos contabilizaram 96 usos, sem duplicação nas novas tentativas e recargas. Sentidos e agendamento de revisão não mudaram. Os testes de banco foram executados com rollback, inclusive falha parcial de um lote e acesso de outro usuário.

## Verificação

2.072 testes em 278 arquivos passaram; tipos, lint focado sem avisos e build isolado aprovados. Revisão do diff desta rodada separada das alterações preexistentes. Snapshot de deploy: baseline de produção verificado, 396 arquivos, apenas seis alterados e dois novos. Nenhum commit/push/merge realizado.

O Supabase MCP não autorizou a consulta de advisors deste projeto; privilégios, security invoker, ausência de mudanças de políticas e isolamento foram verificados diretamente por SQL. Referência: https://supabase.com/docs/guides/database/functions

Evidências: `../evidencias/rodada12-mobile/{provider-perf.json,provider-perf-summary.json,end-perf-old.json,end-perf-new.json,end-perf-summary.json,batch-migration.json,verification.json,api-release-manifest.json}`.

## Disponibilidade e pendências

Backend final publicado como `dpl_CtnWJgzqP3SEpWXZ7vRa8qYj7HUg`, estado **READY**, alias `https://talkito-mu.vercel.app` confirmado. O benchmark de encerramento foi medido na primeira publicação desta rodada; as versões seguintes acrescentaram a sobreposição da confirmação de usos à descoberta de candidatos e o cache pendente por dez minutos, cobertos por regressão, fluxo Android e reteste de API. Não exige novo APK: mantém os contratos usados pelo Android atual. Nenhuma alteração no Google Play ou em listas de testadores nesta rodada.

## Android — versão 30 compatível com o backend final

No AVD exclusivo `talkito_round08` (emulator-5584), foi usado o APK 30 assinado, sem alterar o binário. Login somente com a identidade sintética; conversa iniciada pela API real e transcrição sintética preparada explicitamente para testar o encerramento. Encerramento, confirmação, seleção e salvamento feitos na interface Android.

O resumo abriu e mostrou `mi/meu`, `contento/contente`, `mañana/amanhã` e `comeré/comerei` selecionáveis. `corazon` e `esta`, sem acentos no contexto em questão, ficaram desabilitadas. As quatro palavras válidas foram salvas uma vez, cada uma com um uso. `gato` recebeu dois usos e `perro`, um, sem criar duplicatas. Conferência independente no banco: 20 palavras, nenhuma das duas grafias reprovadas salva.

Telemetria do backend final: entrada de candidatos 1.415 ms; descoberta/verificação dos seis itens 6.035 ms, uma análise e uma revisão independente, quatro válidos e dois reprovados. Salvamento dos quatro válidos: análise em cache 144 ms, verificação 1 ms, persistência 2.688 ms, total 4.846 ms. Esses valores não incluem transporte/renderização e não formam uma comparação antes/depois do emulador. Evidências: `emulator-{before-end,candidates,selection,saved}.png`, `emulator-saved-check.json`, `emulator-timing.json`.

Dispositivo Android físico e medição representativa de todos os idiomas/redes não foram verificados. A latência da IA de palavras novas continua variável.

## Achado na recarga e correção final

Na primeira recarga, os resultados incertos de grafias reprovadas voltaram à IA porque o cache expirava após dois minutos (`reload-before-cache-ttl.json`). Para conversas com a política nova, o resultado pendente agora dura dez minutos, assim como o confirmado. O botão de tentar novamente ignora o cache pendente imediatamente. Não se transforma incerteza em aprovação, não se altera a grafia e não se reaproveitam contextos diferentes. Regressão com avanço de relógio em três minutos confirma ausência de nova chamada na recarga e nova análise após retry explícito.

A validação de encerramento/salvamento no emulador foi feita em `dpl_AMu4GPWQMsoKHBfBE4Kh54v9iE4K`; a alteração posterior é somente essa política de cache. Reteste final de API e limpeza registrados ao concluir.

## Encerramento da rodada

Deploy final `dpl_CtnWJgzqP3SEpWXZ7vRa8qYj7HUg` confirmado READY no alias do aplicativo. Retry manual dos itens incertos retornou HTTP 200; recarga subsequente retornou HTTP 200 **sem chamada lexical de IA**, com grafias reprovadas bloqueadas e todas as contagens iguais (`reload-warm.json`, `reload-check.json`). A regressão com relógio avançado cobre a recarga após três minutos. Sem erros/fatais encontrados na consulta dos logs recentes do deploy final; isso não é uma garantia de ausência de erros em todas as sessões.

Sessões da identidade sintética revogadas globalmente; 196 registros explícitos removidos, identidade de Auth/usuário removida e credenciais privadas excluídas. Demais tabelas auxiliares seguem os cascades do usuário de teste, conforme manifesto. A sessão local foi apagada apenas no AVD exclusivo, que foi desligado. Contas pessoais não foram consultadas nem alteradas nesta rodada.

Não houve publicação de novo APK/AAB, alteração de faixa no Play, commit, push ou merge. Para testar a otimização do backend, basta reabrir a versão de testes atual.
