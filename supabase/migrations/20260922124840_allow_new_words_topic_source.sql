-- Conversas iniciadas ao concluir o modulo Aprender preservam a origem do
-- topico para diferenciar esse fluxo das revisoes de palavras fracas.
alter table public.topics
  drop constraint if exists topics_source_check;

alter table public.topics
  add constraint topics_source_check
  check (
    source is null
    or source = any (
      array[
        'user_custom',
        'ai_suggestion',
        'calendar_based',
        'weak_words',
        'recurring_error',
        'new_words'
      ]
    )
  );
