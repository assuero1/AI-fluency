# Talkito Mobile

Cliente nativo Android/iOS do Talkito, construído com React Native e Expo SDK
57. O projeto Next.js na raiz continua sendo o cliente web e o backend.

## Preparação

```bash
npm ci
cp .env.example .env.local
npm run lint
npx tsc --noEmit
npx expo-doctor
```

Preencha `.env.local` somente com serviços de QA e chaves públicas. O arquivo é
ignorado pelo Git. Nunca copie `service_role`, chaves privadas de IA/TTS, cron
ou webhook para um aplicativo distribuído.

## Development build

Este aplicativo usa módulos nativos para fala e compras, portanto Expo Go não
é um ambiente de teste válido. Com Xcode/Android SDK instalados, use:

```bash
npx expo run:ios
npx expo run:android
```

O fluxo EAS fica em `eas.json`, mas criar conta/projeto/build remoto é uma ação
externa e deve ser feito somente com autorização explícita.

## Estrutura atual

- `src/features/probe/VoiceProbe.tsx`: prova técnica executável.
- `src/audio/AudioCoordinator.ts`: player único e troca de sessão de áudio.
- `src/speech/SpeechInput.tsx`: ditado nativo com edição e fallback de texto.
- `src/auth/`: sessão Supabase e armazenamento seguro em blocos.
- `src/billing/purchases.ts`: inicialização e limpeza da identidade RevenueCat.
- `src/api/speech.ts`: TTS autenticado no backend existente.

O roteiro de validação em aparelhos está em
[`../docs/mobile/probe-runbook.md`](../docs/mobile/probe-runbook.md).
