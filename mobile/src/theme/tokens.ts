import {
  borders,
  designColors,
  elevation,
  layout,
  lineHeight,
  motion,
  radius,
  sectionColors,
  spacing,
  typeScale,
} from '@talkito/contracts';

// Mobile presentation: deliberately independent of the web reference tokens.
// Paleta "Folha Viva" — fórmula do mascote: preenchimento vivo + texto floresta
// escuro (onSolid), nunca branco sobre verde claro (2,3:1). O lima mais puro
// fica na arte cel-shaded (iconGreen/iconHighlight).
export const colors = {
  ...designColors,
  brand: '#52C13F', brandDeep: '#37962C', brandSoft: '#EAF7D8', brandText: '#1D7329',
  chat: '#52C13F', chatDeep: '#37962C', chatSoft: '#EAF7D8', chatText: '#1D7329',
  words: '#7C4FE0', wordsDeep: '#6338C4', wordsSoft: '#F1EBFE', wordsText: '#5B35C7',
  calendar: '#E87A14', calendarDeep: '#C25E08', calendarSoft: '#FDEDD6', calendarText: '#9C4E06',
  progress: '#806117', progressDeep: '#634A0F', progressSoft: '#F8F1DA', progressText: '#725710',
  danger: '#B53B39', dangerDeep: '#932D2B', dangerText: '#932D2B',
  // Família âmbar-sol: toda cor dourada de gamificação (streak, XP, conquistas,
  // celebração, combo) passa por aqui — nenhum hex amarelo ad-hoc nas telas.
  sun: '#F59D1F', sunDeep: '#C97E0D', sunSoft: '#FEF2D8', sunText: '#8A5A00', sunLine: '#F0D45D',
  // Trilha neutra de barras de progresso sobre cartas claras.
  track: '#E3DDD2',
} as const;

// Cor de TEXTO sobre cada sólido de seção. Verdes/laranja vivos levam
// floresta-escuro (fórmula do mascote); violeta/oliva/neutral mantêm branco.
export const onSolid = {
  brand: '#0F3D1E', chat: '#0F3D1E', words: '#FFFFFF', calendar: '#3A1B02',
  progress: '#FFFFFF', neutral: '#FFFFFF',
} as const;

// Níveis do heatmap do calendário (menos → mais prática), do mais claro ao mais cheio.
export const calendarHeat = ['#FFF5DE', '#FFE9B8', '#FFD57B', '#FFB52B'] as const;
export const sections = {
  ...sectionColors,
  brand: { solid: colors.brand, deep: colors.brandDeep, soft: colors.brandSoft, text: colors.brandText },
  chat: { solid: colors.chat, deep: colors.chatDeep, soft: colors.chatSoft, text: colors.chatText },
  calendar: { solid: colors.calendar, deep: colors.calendarDeep, soft: colors.calendarSoft, text: colors.calendarText },
  progress: { solid: colors.progress, deep: colors.progressDeep, soft: colors.progressSoft, text: colors.progressText },
  words: { solid: colors.words, deep: colors.wordsDeep, soft: colors.wordsSoft, text: colors.wordsText },
} as const;
export { borders, elevation, layout, lineHeight, motion, spacing, typeScale };

// Compatibility aliases for existing screens. New foundation components use
// the shared radius names directly.
export const radii = {
  xs: radius.xs,
  small: radius.sm,
  medium: radius.md,
  large: radius.lg,
  xl: radius.xl,
  pill: radius.pill,
} as const;

export { radius };
