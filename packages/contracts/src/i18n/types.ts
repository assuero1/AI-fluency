import type { ptBR } from './pt-BR';
export type UiMessageKey = keyof typeof ptBR;
export type UiMessage = string | { one: string; other: string; zero?: string; two?: string; few?: string; many?: string };
export type UiCatalog = Record<UiMessageKey, UiMessage>;
type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | Placeholders<Rest> : never;
type MessageText<T> = T extends string ? T : T extends { other: infer S extends string } ? S : never;
export type UiMessageParams = { [K in UiMessageKey]: {
  [P in Placeholders<MessageText<typeof ptBR[K]>> | (typeof ptBR[K] extends string ? never : 'count')]: P extends 'count' ? number : string;
} };
export type UiTranslationArgs<K extends UiMessageKey> = keyof UiMessageParams[K] extends never ? [params?: UiMessageParams[K]] : [params: UiMessageParams[K]];
