# AGENTS.md

Notas operacionais para desenvolvimento e testes do Talkito (web = Next.js na raiz; mobile = Expo em `mobile/`).

## Verificação de UI no emulador Android (lição 2026-09-16)

- **`uiautomator dump` pode devolver estado defasado ou da janela errada** enquanto o app React Native está vivo: durante a validação do prefetch ele mostrou repetidamente o launcher/home enquanto o app já tinha navegado e processado os toques. Consequência: ~1h perseguindo a tese fantasma de "o app ignora toques sintéticos". Verdade na tela = `adb exec-out screencap -p` + leitura da imagem (os toques estavam funcionando: mensagem enviada, toast fechado, play disparado). Regra: antes de concluir que input/estado está quebrado, screencap.
- **Validação da fila de áudio sem screenshots**: `adb logcat -c` + `adb logcat -v time > arquivo.log` em background durante a reprodução. As linhas `[speech-trace]` do ReactNativeJS (`toggle`, `message-state`, `queue-start`, `native-queue`, `queue-append` com `sentenceIndex`/`duration`/`ended`) provam ponta a ponta: fila nativa avança sem novo `queue-start` entre frases (seamless), durações corretas e destaque seguindo a frase.
- **Logs de síntese/cache do servidor**: `/private/tmp/next-dev.log` (stdout+stderr do `next dev` :3000). As linhas `[captioned] hit/miss/síntese` cobrem o caminho do `deepinfra-kokoro` desde o fix de 2026-09-16 em `lib/kokoro/cache.ts` (`getOrCreateCachedSpeech` também loga) — antes só o ramo de word-timestamps logava, e a suspeita errada era "o nohup engole logs".
- **Padrão de prova do prefetch por log**: mensagem nova → `POST /api/conversations/{id}/messages 201` dispara o warm (frase 1 sozinha para o autoplay, resto em paralelo com concorrência 3); no play, `POST /api/voice/captioned` com `[captioned] hit … (Xms)` + `GET /api/voice/{id}` em milissegundos = frases vindas do cache em vez de sintetizar na hora.
- **Toast dev conhecido**: `Can't perform a React state update on a component that hasn't mounted yet` aparece como toast do dev menu neste build — aviso dev-only (side-effect em render), não quebra o fluxo; não confundir com defeito do teste.

## Limites de sessão/sessões longas (lição 2026-09-16)

- O GLM-5.3-Flash (DeepInfra) rejeita requests com **mais de 30 imagens** por request (`Too many images in request: 31 > 30`), e o `/compact` também falha porque o resumo carrega o mesmo histórico. Em sessões de verificação visual longa, preferir logs/logcat e screencap pontual em vez de screenshots em série; se a sessão travar, retomar em sessão nova lendo `~/.zcode/cli/rollout/model-io-sess_*.jsonl` (o histórico completo fica em texto).
