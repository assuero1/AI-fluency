/**
 * Primitive visual contract shared by web-derived native surfaces.
 *
 * Source of truth: W/app/globals.css at the frozen web SHA
 * a7a6e0c25bb18a57f8f44b97752f4e2fdef4d744. The source ranges below are
 * intentionally recorded beside the values so a later parity audit can trace
 * every token without importing CSS, DOM values, or React objects.
 */

export const designColors = {
  background: '#FAF8F5',
  surface: '#FFFFFF',
  text: '#1F1F1F',
  muted: '#66625C',
  subtle: '#6F6A63',
  line: '#E8E2D8',
  lineDeep: '#D9D0C2',
  lineSoft: '#EFE9DF',
  surfaceMuted: '#F8F5EE',
  surface2: '#F5F1E9',
  brand: '#58CC02',
  brandDeep: '#58A700',
  brandSoft: '#E7F8D5',
  brandText: '#417C00',
  chat: '#1CB0F6',
  chatDeep: '#148FD6',
  chatSoft: '#DDF1FE',
  chatText: '#0D649A',
  words: '#A560FF',
  wordsDeep: '#8549E8',
  wordsSoft: '#F1E6FF',
  wordsText: '#7443C9',
  calendar: '#FF9600',
  calendarDeep: '#D97C00',
  calendarSoft: '#FFEED6',
  calendarText: '#A35A00',
  progress: '#FFC800',
  progressDeep: '#C79A00',
  progressSoft: '#FFF3C4',
  progressText: '#8A6A00',
  neutral: '#52667A',
  neutralDeep: '#3F5062',
  neutralSoft: '#E9EEF3',
  warning: '#805900',
  warningSoft: '#FFF3CF',
  info: '#1F64B3',
  infoSoft: '#E7F1FF',
  danger: '#FF4B4B',
  dangerDeep: '#D9372B',
  dangerText: '#B02D21',
  dangerSoft: '#FFE5E3',
  darkCta: '#111111',
  streak: '#F59D1F',
  white: '#FFFFFF',
  iconInk: '#143823',
  iconGreen: '#6EC41A',
  iconHighlight: '#A6EB34',
} as const;

export type SectionTone = 'brand' | 'chat' | 'words' | 'calendar' | 'progress' | 'neutral';

export const sectionColors = {
  brand: { solid: designColors.brand, deep: designColors.brandDeep, soft: designColors.brandSoft, text: designColors.brandText },
  chat: { solid: designColors.chat, deep: designColors.chatDeep, soft: designColors.chatSoft, text: designColors.chatText },
  words: { solid: designColors.words, deep: designColors.wordsDeep, soft: designColors.wordsSoft, text: designColors.wordsText },
  calendar: { solid: designColors.calendar, deep: designColors.calendarDeep, soft: designColors.calendarSoft, text: designColors.calendarText },
  progress: { solid: designColors.progress, deep: designColors.progressDeep, soft: designColors.progressSoft, text: designColors.progressText },
  neutral: { solid: designColors.neutral, deep: designColors.neutralDeep, soft: designColors.neutralSoft, text: designColors.neutralDeep },
} as const;

export const spacing = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 } as const;

export const radius = { xs: 8, sm: 12, md: 16, lg: 24, xl: 32, pill: 999 } as const;

export const layout = {
  phoneMaxWidth: 430,
  navigationHeight: 86,
  screenPadding: 24,
  cardPadding: 24,
  minimumActionHeight: 56,
  minimumDialogActionHeight: 50,
  minimumTouchTarget: 48,
} as const;

export const typeScale = {
  caption: 12,
  loadingNote: 13,
  meta: 14,
  body: 16,
  rowTitle: 17,
  centeredSubtitle: 18,
  sectionTitle: 20,
  centeredTitle: 28,
  title: 31,
} as const;

export const fontWeight = { regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 } as const;

export const lineHeight = { body: 1.45, title: 1.05, subtitle: 1.35, rowTitle: 1.25, rowMeta: 1.4 } as const;

export const borders = { hairline: 1, focusWidth: 3, focusOffset: 3 } as const;

export const elevation = {
  soft: [
    { x: 0, y: 16, blur: 40, color: '#1F1F1F', opacity: 0.08 },
  ],
  card: [
    { x: 0, y: 1, blur: 2, color: '#1F1910', opacity: 0.04 },
    { x: 0, y: 10, blur: 28, color: '#1F1910', opacity: 0.06 },
  ],
  ctaOffsetY: 2,
} as const;

export const motion = {
  pressMs: 110,
  fastMs: 160,
  baseMs: 240,
  springMs: 420,
  loadingTipMs: 2500,
  loadingSceneDelayMs: 250,
  easeOut: [0.23, 1, 0.32, 1],
  easeInOut: [0.77, 0, 0.175, 1],
  easeSpring: [0.34, 1.4, 0.64, 1],
} as const;

export const designTokenOrigins = {
  colors: {
    background: 'W/app/globals.css:3 --bg',
    surface: 'W/app/globals.css:4 --surface',
    text: 'W/app/globals.css:5 --text',
    muted: 'W/app/globals.css:6 --muted',
    subtle: 'W/app/globals.css:7 --subtle',
    line: 'W/app/globals.css:8 --line',
    lineDeep: 'W/app/globals.css:9 --line-deep',
    lineSoft: 'W/app/globals.css:84 --line-soft',
    surfaceMuted: 'W/app/globals.css:81 --surface-muted',
    surface2: 'W/app/globals.css:85 --surface-2',
    brand: 'W/app/globals.css:13 --brand',
    brandDeep: 'W/app/globals.css:14 --brand-deep',
    brandSoft: 'W/app/globals.css:15 --brand-soft',
    brandText: 'W/app/globals.css:49 --section-text',
    chat: 'W/app/globals.css:16 --chat',
    chatDeep: 'W/app/globals.css:17 --chat-deep',
    chatSoft: 'W/app/globals.css:18 --chat-soft',
    chatText: 'W/app/globals.css:100 .section-chat --section-text',
    words: 'W/app/globals.css:19 --palavras',
    wordsDeep: 'W/app/globals.css:20 --palavras-deep',
    wordsSoft: 'W/app/globals.css:21 --palavras-soft',
    wordsText: 'W/app/globals.css:101 .section-palavras --section-text',
    calendar: 'W/app/globals.css:22 --calendario',
    calendarDeep: 'W/app/globals.css:23 --calendario-deep',
    calendarSoft: 'W/app/globals.css:24 --calendario-soft',
    calendarText: 'W/app/globals.css:103 .section-calendario --section-text',
    progress: 'W/app/globals.css:25 --progresso',
    progressDeep: 'W/app/globals.css:26 --progresso-deep',
    progressSoft: 'W/app/globals.css:27 --progresso-soft',
    progressText: 'W/app/globals.css:104 .section-progresso --section-text',
    neutral: 'W/app/globals.css:28 --neutral',
    neutralDeep: 'W/app/globals.css:29 --neutral-deep',
    neutralSoft: 'W/app/globals.css:30 --neutral-soft',
    warning: 'W/app/globals.css:33 --warning',
    warningSoft: 'W/app/globals.css:34 --warning-soft',
    info: 'W/app/globals.css:35 --info',
    infoSoft: 'W/app/globals.css:36 --info-soft',
    danger: 'W/app/globals.css:37 --danger',
    dangerDeep: 'W/app/globals.css:38 --danger-deep',
    dangerText: 'W/app/globals.css:39 --danger-text',
    dangerSoft: 'W/app/globals.css:40 --danger-soft',
    darkCta: 'W/app/globals.css:41 --dark-cta',
    streak: 'W/app/globals.css:80 --streak',
    white: 'W/app/globals.css:4 --surface',
    iconInk: 'W/components/TalkitoIcon.tsx:217 stroke #143823',
    iconGreen: 'W/components/TalkitoIcon.tsx:216 fill #6ec41a',
    iconHighlight: 'W/components/TalkitoIcon.tsx:221 fill #a6eb34',
  },
  sections: {
    brand: 'W/app/globals.css:46-49 default section aliases',
    chat: 'W/app/globals.css:100 .section-chat',
    words: 'W/app/globals.css:101 .section-palavras',
    calendar: 'W/app/globals.css:103 .section-calendario',
    progress: 'W/app/globals.css:104 .section-progresso',
    neutral: 'W/app/globals.css:105 .section-neutral',
  },
  spacing: {
    1: 'W/app/globals.css:60 --space-1',
    2: 'W/app/globals.css:61 --space-2',
    3: 'W/app/globals.css:62 --space-3',
    4: 'W/app/globals.css:63 --space-4',
    5: 'W/app/globals.css:64 --space-5',
    6: 'W/app/globals.css:65 --space-6',
    8: 'W/app/globals.css:66 --space-8',
    10: 'W/app/globals.css:67 --space-10',
  },
  radius: {
    xs: 'W/app/globals.css:72 --radius-xs',
    sm: 'W/app/globals.css:73 --radius-sm',
    md: 'W/app/globals.css:74 --radius-md',
    lg: 'W/app/globals.css:75 --radius-lg',
    xl: 'W/app/globals.css:76 --radius-xl',
    pill: 'W/app/globals.css:77 --radius-pill',
  },
  layout: {
    phoneMaxWidth: 'W/app/globals.css:162 .phone-shell width',
    navigationHeight: 'W/app/globals.css:55 --nav-height',
    screenPadding: 'W/app/globals.css:56 --screen-pad',
    cardPadding: 'W/app/globals.css:69 --card-pad',
    minimumActionHeight: 'W/app/globals.css:515 shared action min-height',
    minimumDialogActionHeight: 'W/app/globals.css:2538-2542 modal action min-height',
    minimumTouchTarget: 'W/app/globals.css:214-219 chat header action target',
  },
  typeScale: {
    caption: 'W/app/globals.css:1007 caption font-size',
    loadingNote: 'W/app/globals.css:3635-3639 loading note font-size',
    meta: 'W/app/globals.css:718-723 .row-meta',
    body: 'W/app/globals.css:121 root font-size',
    rowTitle: 'W/app/globals.css:711-715 .row-title',
    centeredSubtitle: 'W/app/globals.css:743-745 centered subtitle',
    sectionTitle: 'W/app/globals.css:349-353 .section-title',
    centeredTitle: 'W/app/globals.css:739-740 centered title',
    title: 'W/app/globals.css:329-335 .title',
  },
  fontWeight: {
    regular: 'W/app/globals.css:3288 .interval-hint',
    medium: 'W/app/globals.css:122 root font-weight',
    semibold: 'W/app/globals.css:1073 .word-row-foot',
    bold: 'W/app/globals.css:714 .row-title',
    extrabold: 'W/app/globals.css:522 shared action font-weight',
    black: 'W/app/globals.css:333 .title',
  },
  lineHeight: {
    body: 'W/app/globals.css:123 root line-height',
    title: 'W/app/globals.css:335 .title',
    subtitle: 'W/app/globals.css:342 .subtitle',
    rowTitle: 'W/app/globals.css:715 .row-title',
    rowMeta: 'W/app/globals.css:723 .row-meta',
  },
  borders: {
    hairline: 'W/app/globals.css:518 shared action border',
    focusWidth: 'W/app/globals.css:2676 global focus outline',
    focusOffset: 'W/app/globals.css:2677 global focus outline offset',
  },
  elevation: {
    soft: 'W/app/globals.css:57 --shadow-soft',
    card: 'W/app/globals.css:86 --shadow-card',
    ctaOffsetY: 'W/app/globals.css:87 --shadow-cta',
  },
  motion: {
    pressMs: 'W/app/globals.css:88 --motion-press',
    fastMs: 'W/app/globals.css:89 --motion-fast',
    baseMs: 'W/app/globals.css:90 --motion-base',
    springMs: 'W/app/globals.css:91 --motion-spring',
    loadingTipMs: 'W/components/LoadingScene.tsx:9 TIP_INTERVAL_MS',
    loadingSceneDelayMs: 'W/app/globals.css:3079-3084 loading scene delay',
    easeOut: 'W/app/globals.css:92 --ease-out',
    easeInOut: 'W/app/globals.css:93 --ease-inout',
    easeSpring: 'W/app/globals.css:94 --ease-spring',
  },
} as const;
