import type { TalkitoIconName } from './TalkitoIcon';

// Ícones ilustrados "Matte Toy": preenchimentos chapados, face escura deslocada
// e sombra curta. Os PNGs originais continuam apenas como fallback legado.
// O metadata paint preserva as formas existentes sem emitir gradientes no SVG.
const gloss = (_cx: string, _cy: string, _rx: string, _ry: string, _rot = '0') => '';
const paint = (id: string, color: string) => `<paint id="${id}" color="${color}"/>`;
const greenGrad = (id: string) => paint(id, '#A6EB34');
const goldGrad = (id: string) => paint(id, '#F59D1F');
const violetGrad = (id: string) => paint(id, '#9A72E8');
const orangeGrad = (id: string) => paint(id, '#F59D1F');
const blueGrad = (id: string) => paint(id, '#75C4E9');
const redGrad = (id: string) => paint(id, '#E76B60');
const paperGrad = (id: string) => paint(id, '#FFF8E8');

// Marca/feature escalam 1.15 (presença); controles de áudio/envio ficam em 1.0.
const svg = (paints: string, body: string, scale = 1.15) => {
  const colors = new Map(
    Array.from(paints.matchAll(/<paint id="([^"]+)" color="([^"]+)"\/>/g), ([, id, color]) => [id, color]),
  );
  const flatBody = body.replace(/url\(#([^)]+)\)/g, (_, id: string) => colors.get(id) ?? '#A6EB34');
  const sideFace = flatBody
    .replace(/fill="(?!none)[^"]*"/g, 'fill="#1D3B24"')
    .replace(/stroke="(?!none)[^"]*"/g, 'stroke="#1D3B24"')
    .replace(/ opacity="[^"]*"/g, '');
  return `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><ellipse cx="12" cy="21.1" rx="6.8" ry="0.9" fill="#1D3B24" opacity=".24"/><g transform="translate(12 12) scale(${scale}) translate(-12 -12)"><g transform="translate(.6 .7)" opacity=".2">${sideFace}</g>${flatBody}</g></svg>`;
};

export const softPuffSvg: Partial<Record<TalkitoIconName, string>> = {
  'streak-flame': svg(goldGrad('spF'), '<path d="M12 2C8.2 5.8 6.4 9 6.4 12.8a5.6 5.6 0 0 0 11.2 0C17.6 9 15.8 5.8 12 2Z" fill="url(#spF)"/><path d="M12 4.6c-2.5 3-3.9 5.5-3.9 8.2a3.9 3.9 0 0 0 7.8 0c0-2.7-1.4-5.2-3.9-8.2Z" fill="#FFF3C4" opacity=".55"/><path d="M12 9.5c-1.6 1.8-2.3 3.1-2.3 4.6a2.3 2.3 0 0 0 4.6 0c0-1.5-.7-2.8-2.3-4.6Z" fill="#FFFDF2" opacity=".95"/>' + gloss('9.6', '8.2', '1.5', '2.2', '-18')),

  trophy: svg(goldGrad('spT'), '<path d="M8.2 4.5c-1.8.4-2.9 1-3.4 1.6.2 1.7 1 2.9 2.4 3.6" stroke="#F0A31A" stroke-width="1.6" stroke-linecap="round" fill="none"/><path d="M15.8 4.5c1.8.4 2.9 1 3.4 1.6-.2 1.7-1 2.9-2.4 3.6" stroke="#F0A31A" stroke-width="1.6" stroke-linecap="round" fill="none"/><path d="M6.5 3.5h11v5.2a5.5 5.5 0 0 1-11 0Z" fill="url(#spT)"/><path d="M12 6.4l.7 1.5 1.6.2-1.2 1.1.3 1.6-1.4-.8-1.4.8.3-1.6-1.2-1.1 1.6-.2Z" fill="#FFFFFF" opacity=".85"/><path d="M10.6 14h2.8v2.6c0 .9-.6 1.4-1.4 1.4s-1.4-.5-1.4-1.4Z" fill="#F0A31A"/><rect x="7.8" y="17.8" width="8.4" height="2.9" rx="1.45" fill="url(#spT)"/><path d="M7.8 19.6h8.4" stroke="#C97E0D" stroke-width="1" opacity=".5"/>' + gloss('8.4', '5.4', '1.1', '1.7')),

  brain: svg(violetGrad('spB'), '<path d="M12 3.2c-2 0-3.1 1-3.6 2-1.9.2-3.2 1.5-3.2 3.3 0 .7.2 1.3.5 1.8-.8.6-1.2 1.5-1.2 2.5 0 1.7 1.2 3 2.9 3.3.5 1.5 1.9 2.5 4.6 2.5s4.1-1 4.6-2.5c1.7-.3 2.9-1.6 2.9-3.3 0-1-.4-1.9-1.2-2.5.3-.5.5-1.1.5-1.8 0-1.8-1.3-3.1-3.2-3.3-.5-1-1.6-2-3.6-2Z" fill="url(#spB)"/><path d="M12 6.5v9.8" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" opacity=".55" fill="none"/><path d="M9 9.2c1.2.4 1.6 1.1 1.6 2M15 12.6c-1.2.4-1.6 1.1-1.6 2" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round" opacity=".4" fill="none"/><circle cx="9.8" cy="15" r=".8" fill="#FFFFFF" opacity=".6"/><circle cx="14.4" cy="8.4" r=".8" fill="#FFFFFF" opacity=".6"/><circle cx="15.2" cy="15.4" r=".6" fill="#FFFFFF" opacity=".45"/>'),

  sparkles: svg(greenGrad('spS'), '<path d="M10.5 3.5l1.5 5.2 5.2 1.5-5.2 1.5-1.5 5.2-1.5-5.2-5.2-1.5 5.2-1.5Z" fill="url(#spS)"/><path d="M17.6 14.2l.8 2.6 2.6.8-2.6.8-.8 2.6-.8-2.6-2.6-.8 2.6-.8Z" fill="url(#spS)" opacity=".85"/>' + gloss('9', '7', '0.8', '1.3', '-20')),

  'calendar-desk': svg(orangeGrad('spC') + paperGrad('spCp'), '<path d="M7 4.2V2.8M17 4.2V2.8" stroke="#C25E08" stroke-width="1.8" stroke-linecap="round"/><rect x="3.6" y="4" width="16.8" height="17" rx="4" fill="url(#spCp)"/><path d="M3.6 8.6c0-2.5 1.8-4.6 4-4.6h8.8c2.2 0 4 2.1 4 4.6v.9H3.6Z" fill="url(#spC)"/><circle cx="8" cy="13.4" r="1.15" fill="#E87A14"/><circle cx="12" cy="13.4" r="1.15" fill="#F0A31A"/><circle cx="16" cy="13.4" r="1.15" fill="#52C13F"/><circle cx="8" cy="17.2" r="1.15" fill="#F0C9A0"/><circle cx="12" cy="17.2" r="1.15" fill="#F0C9A0"/>' + gloss('6.6', '6.3', '1', '1.4', '-24')),

  target: svg(greenGrad('spG'), '<circle cx="12" cy="12" r="8.6" fill="#F59D1F"/><circle cx="12" cy="12" r="5.4" fill="#FFFFFF"/><circle cx="12" cy="12" r="2.6" fill="url(#spG)"/>' + gloss('8.6', '8', '1.8', '1.1', '-30')),

  'check-stamp': svg(greenGrad('spK'), '<path d="M12 2.6l1.9 1.5 2.4-.3 1 2.2 2.2 1-.3 2.4 1.5 1.9-1.5 1.9.3 2.4-2.2 1-1 2.2-2.4-.3-1.9 1.5-1.9-1.5-2.4.3-1-2.2-2.2-1 .3-2.4L1.8 12l1.5-1.9-.3-2.4 2.2-1 1-2.2 2.4.3Z" fill="url(#spK)"/><circle cx="12" cy="12" r="6.6" fill="#1D3B24" opacity=".08"/><path d="M8.4 12.2l2.4 2.4 4.8-5" stroke="#FFFFFF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' + gloss('7.8', '7.4', '1.1', '1.7', '-24')),

  'book-open': svg(violetGrad('spO'), '<path d="M12 6.2C10.3 4.9 7.9 4.3 4.4 4.3c-.6 0-1 .4-1 1v11.2c0 .6.4 1 1 1 3.5 0 5.9.6 7.6 1.9.2.2.6.2.8 0 1.7-1.3 4.1-1.9 7.6-1.9.6 0 1-.4 1-1V5.3c0-.6-.4-1-1-1-3.5 0-5.9.6-7.6 1.9Z" fill="url(#spO)"/><path d="M12 6.6v12.6" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round" opacity=".7"/><path d="M12 6.6c1.7-1.2 4-1.8 7.2-1.9v10.9c-3 .1-5.5.7-7.2 1.7Z" fill="#1D3B24" opacity=".1"/><path d="M5.6 8c1.8.1 3.2.5 4.4 1.1M5.6 11c1.8.1 3.2.5 4.4 1.1M18.4 8c-1.8.1-3.2.5-4.4 1.1M18.4 11c-1.8.1-3.2.5-4.4 1.1" stroke="#FFFFFF" stroke-width="1.1" stroke-linecap="round" opacity=".45" fill="none"/>' + gloss('6.6', '6.4', '1', '1.4', '-20')),

  'clock-timer': svg(orangeGrad('spCl') + paperGrad('spClp'), '<path d="M12 3.4V1.8" stroke="#C25E08" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="13" r="8.6" fill="url(#spCl)"/><circle cx="12" cy="13" r="6.4" fill="url(#spClp)"/><path d="M12 8.2v1M12 16.8v1M7.2 13h1M15.8 13h1" stroke="#C7BBA6" stroke-width="1.1" stroke-linecap="round"/><path d="M12 9.6V13l2.4 1.6" stroke="#1D3B24" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="13" r=".9" fill="#E87A14"/>' + gloss('8.6', '9.4', '1.6', '1', '-30')),

  lightning: svg(goldGrad('spL'), '<path d="M13.4 2.2L5.8 13h4.6l-1.6 8.8L17.8 10h-4.9l1.4-7.8Z" fill="url(#spL)"/><path d="M12.4 5.4L9 10.4h2.4l-.8 4.6 3.4-5.4h-2.4l.8-4.2Z" fill="#FFF7DC" opacity=".8"/>' + gloss('9.4', '7.4', '0.9', '1.6', '-16')),

  'listening-bubble': svg(blueGrad('spLi'), '<path d="M12 3.4c-5 0-8.6 3-8.6 7 0 2.3 1.2 4.3 3.1 5.6L5.6 20l4.2-2.1c.7.1 1.4.2 2.2.2 5 0 8.6-3 8.6-7s-3.6-7.8-8.6-7.8Z" fill="url(#spLi)"/><path d="M8.6 10.4v1.6M12 8.8v4.8M15.4 10.4v1.6" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>' + gloss('8', '7', '1.2', '1.6', '-20')),

  'alert-badge': svg(redGrad('spA'), '<circle cx="12" cy="12" r="9" fill="url(#spA)"/><path d="M12 6.8v6" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16.2" r="1.2" fill="#FFFFFF"/>' + gloss('8.6', '7.8', '1.6', '1.1', '-30')),

  'growth-stairs': svg(greenGrad('spGr'), '<rect x="3.4" y="15.2" width="5.2" height="5.4" rx="1.4" fill="#8BDD52"/><rect x="9.4" y="10.4" width="5.2" height="10.2" rx="1.4" fill="url(#spGr)"/><rect x="15.4" y="5.4" width="5.2" height="15.2" rx="1.4" fill="url(#spGr)"/><path d="M14.6 3.4h5.8v5.8" stroke="#3DA92F" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' + gloss('17.6', '8', '0.9', '1.5')),

  'lock-gold': svg(goldGrad('spLo'), '<path d="M8 10.4V8a4 4 0 0 1 8 0v2.4" stroke="#F0A31A" stroke-width="2" stroke-linecap="round" fill="none"/><rect x="4.8" y="10.2" width="14.4" height="10.6" rx="3.4" fill="url(#spLo)"/><circle cx="12" cy="14.8" r="1.5" fill="#FFFFFF"/><path d="M12 15.8v2.2" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>' + gloss('8.2', '12.8', '1.1', '1.6', '-18')),

  'party-popper': svg(violetGrad('spP'), '<path d="M9.2 14.8L3.4 20.6c-.9.9-2.3-.1-1.8-1.3l3.2-7.4 4.4 2.9Z" fill="url(#spP)"/><path d="M9.6 14.4c-1.2-1.2-1.6-3.4-1-4.9 1.5-.6 3.7-.2 4.9 1 1.2 1.2 1.6 3.4 1 4.9-1.5.6-3.7.2-4.9-1Z" fill="url(#spP)"/><circle cx="17.4" cy="4.6" r="1.3" fill="#F59D1F"/><circle cx="20.6" cy="9" r="1.1" fill="#52C13F"/><circle cx="15.6" cy="2.6" r="1" fill="#2E9BE0"/><path d="M19.4 13.4l1.4 1.4M21 5.8l1.2-.6" stroke="#E87A14" stroke-width="1.4" stroke-linecap="round"/>' + gloss('10.4', '12.6', '0.7', '1.1', '-24')),

  microphone: svg(greenGrad('spM'), '<rect x="9.2" y="2.6" width="5.6" height="10.6" rx="2.8" fill="url(#spM)"/><path d="M6.2 11.4a5.8 5.8 0 0 0 11.6 0" stroke="#3DA92F" stroke-width="1.8" stroke-linecap="round" fill="none"/><path d="M12 17.2v3.4" stroke="#3DA92F" stroke-width="1.8" stroke-linecap="round"/><path d="M9.2 20.6h5.6" stroke="#3DA92F" stroke-width="1.8" stroke-linecap="round"/>' + gloss('10.8', '5', '0.8', '1.8'), 1),

  lightbulb: svg(goldGrad('spLb'), '<path d="M12 2.8a6.4 6.4 0 0 0-3.7 11.6c.7.5 1.1 1.2 1.1 2v.4h5.2v-.4c0-.8.4-1.5 1.1-2A6.4 6.4 0 0 0 12 2.8Z" fill="url(#spLb)"/><rect x="9.6" y="18.2" width="4.8" height="1.5" rx="0.75" fill="#C25E08"/><rect x="10.2" y="20.2" width="3.6" height="1.4" rx="0.7" fill="#C25E08" opacity=".8"/><path d="M9.8 12.6c1.4-1 3-1 4.4 0" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round" opacity=".55" fill="none"/>' + gloss('9.4', '6.4', '1.2', '1.7', '-18')),

  'travel-suitcase': svg(orangeGrad('spTs'), '<path d="M9.4 5.6V4.4c0-1 .7-1.8 1.7-1.8h1.8c1 0 1.7.8 1.7 1.8v1.2" stroke="#C25E08" stroke-width="1.7" stroke-linecap="round" fill="none"/><rect x="4.4" y="5.6" width="15.2" height="14.2" rx="3.4" fill="url(#spTs)"/><path d="M8.4 5.6v14.2M15.6 5.6v14.2" stroke="#FFFFFF" stroke-width="1.3" opacity=".45"/><circle cx="18" cy="8.6" r="1.4" fill="#FFFFFF" opacity=".55"/>' + gloss('7.6', '8.4', '1.1', '1.6', '-16')),

  'remote-laptop': svg(blueGrad('spR'), '<rect x="4" y="4.6" width="16" height="10.6" rx="2.2" fill="url(#spR)"/><path d="M2.6 17.4c.2-.9 1-1.4 1.9-1.4h15c.9 0 1.7.5 1.9 1.4l.2.8H2.4Z" fill="url(#spR)" opacity=".85"/><path d="M8 8.4c1.4-.7 2.6-.9 4-.9M6.8 10.6c2.2-1 4.6-1.3 7-1" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round" opacity=".5" fill="none"/>' + gloss('7', '7', '1.1', '1.5', '-20')),

  'user-round': svg(greenGrad('spU'), '<circle cx="12" cy="8.4" r="3.9" fill="url(#spU)"/><path d="M4.8 19.4c.8-3.6 3.7-5.6 7.2-5.6s6.4 2 7.2 5.6c.1.6-.3 1.2-1 1.2H5.8c-.7 0-1.1-.6-1-1.2Z" fill="url(#spU)"/>' + gloss('10.4', '6.4', '1', '1.5', '-16')),

  users: svg(greenGrad('spUs'), '<circle cx="9" cy="8.8" r="3.4" fill="url(#spUs)"/><path d="M2.8 18.8c.7-3.1 3.2-4.9 6.2-4.9 1.4 0 2.7.4 3.7 1.1-1.6 1-2.7 2.3-3.1 3.8Z" fill="url(#spUs)" opacity=".8"/><circle cx="16" cy="9.4" r="3" fill="url(#spUs)" opacity=".75"/><path d="M13.4 14.9c2.8-.4 5.4 1.2 6.2 4.1h-6" fill="url(#spUs)" opacity=".75"/>' + gloss('7.8', '7', '0.8', '1.2', '-16')),

  'speech-bubble': svg(greenGrad('spSp'), '<path d="M12 3.2c-5.2 0-9 3.2-9 7.4 0 2.4 1.3 4.5 3.4 5.9-.2 1.2-.8 2.4-1.9 3.4 1.9-.2 3.5-.9 4.7-1.8.9.2 1.8.4 2.8.4 5.2 0 9-3.2 9-7.4s-3.8-7.9-9-7.9Z" fill="url(#spSp)"/><circle cx="8.4" cy="10.8" r="1.2" fill="#FFFFFF"/><circle cx="12" cy="10.8" r="1.2" fill="#FFFFFF"/><circle cx="15.6" cy="10.8" r="1.2" fill="#FFFFFF"/>' + gloss('8', '6.8', '1.4', '1', '-24')),

  'badge-essential': svg(greenGrad('spBe'), '<path d="M8.2 13.6L6.4 21l3.2-1.7 2.4 1.7 1.2-3.4" fill="none"/><path d="M9 13.2l-2.6 7.4 3.1-1.6 2.3 1.6 1.2-3.2" stroke="#3DA92F" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="14.4" cy="8.6" r="6.2" fill="url(#spBe)"/><path d="M14.4 5.4l1 2 2.2.3-1.6 1.6.4 2.2-2-1-2 1 .4-2.2-1.6-1.6 2.2-.3Z" fill="#FFFFFF" opacity=".9"/>' + gloss('11.8', '5.8', '1', '1.4', '-20')),

  'badge-native': svg(blueGrad('spBn'), '<path d="M9 13.2l-2.6 7.4 3.1-1.6 2.3 1.6 1.2-3.2" stroke="#2E9BE0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="14.4" cy="8.6" r="6.2" fill="url(#spBn)"/><path d="M14.4 5.4l1 2 2.2.3-1.6 1.6.4 2.2-2-1-2 1 .4-2.2-1.6-1.6 2.2-.3Z" fill="#FFFFFF" opacity=".9"/>' + gloss('11.8', '5.8', '1', '1.4', '-20')),

  'badge-power': svg(violetGrad('spBp'), '<path d="M9 13.2l-2.6 7.4 3.1-1.6 2.3 1.6 1.2-3.2" stroke="#7C4FE0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="14.4" cy="8.6" r="6.2" fill="url(#spBp)"/><path d="M14.4 4.9v3.7M12.6 6.7h3.6" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>' + gloss('11.8', '5.8', '1', '1.4', '-20')),

  'bot-chameleon': svg(greenGrad('spBo'), '<rect x="4" y="6.4" width="16" height="13" rx="4.6" fill="url(#spBo)"/><path d="M12 6.2V3.6" stroke="#3DA92F" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="3" r="1.3" fill="#F59D1F"/><circle cx="8.9" cy="12" r="1.5" fill="#FFFFFF"/><circle cx="15.1" cy="12" r="1.5" fill="#FFFFFF"/><circle cx="8.9" cy="12" r="0.7" fill="#1D3B24"/><circle cx="15.1" cy="12" r="0.7" fill="#1D3B24"/><path d="M9.4 16h5.2" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round" opacity=".6"/>' + gloss('7', '9', '1', '1.4', '-18')),

  'teacher-chameleon': svg(greenGrad('spTe'), '<path d="M12 4.6c-4 0-6.6 2.2-6.6 5.4 0 2 .9 3.6 2.4 4.7l-.7 3.9c-.1.7.6 1.2 1.2.9l3-1.8c.2 0 .5.1.7.1 4 0 6.6-2.2 6.6-5.4V10c0-3.2-2.6-5.4-6.6-5.4Z" fill="url(#spTe)"/><circle cx="9.2" cy="10.6" r="2" fill="#FFFFFF"/><circle cx="14.8" cy="10.6" r="2" fill="#FFFFFF"/><circle cx="9.2" cy="10.6" r="0.9" fill="#1D3B24"/><circle cx="14.8" cy="10.6" r="0.9" fill="#1D3B24"/><path d="M11.2 10.6h1.6" stroke="#1D3B24" stroke-width="1.2"/>' + gloss('7.6', '7.4', '1', '1.4', '-20')),

  'chameleon-standing': svg(greenGrad('spCh'), '<path d="M16.8 20.2c2.9 0 4.9-1.7 4.9-4.2 0-1.4-.7-2.6-1.8-3.3.1-.4.1-.8.1-1.2 0-3.6-3.1-6.3-7.4-6.3-2 0-3.2.9-3.7 1.9-1.9.3-3.2 1.6-3.2 3.4 0 .7.2 1.3.5 1.9-.6.6-.9 1.4-.9 2.3 0 1.9 1.5 3.3 3.6 3.3h.3c-.2 1.3.6 2.2 2 2.2Z" fill="url(#spCh)"/><path d="M19.9 12.7c1.2.4 1.8 1.6 1.8 3.3 0 2-1.4 3.4-3.6 3.5" stroke="#3DA92F" stroke-width="1.6" stroke-linecap="round" fill="none"/><circle cx="10.2" cy="9.4" r="1.7" fill="#FFFFFF"/><circle cx="10.2" cy="9.4" r="0.8" fill="#1D3B24"/><path d="M6.4 12.4h11.2" stroke="#3DA92F" stroke-width="1.2" opacity=".5"/>' + gloss('7.6', '7.8', '1.1', '1.6', '-20')),


  // Aba Início — casa em Soft Puff (antes usava o traço utilitário genérico).
  home: svg(greenGrad('spH'), '<path d="M4.6 11.2L12 4.6l7.4 6.6v7.4a1.8 1.8 0 0 1-1.8 1.8h-3.8v-5.2a1.8 1.8 0 0 0-3.6 0v5.2H6.4a1.8 1.8 0 0 1-1.8-1.8Z" fill="url(#spH)"/><path d="M12 4.6l7.4 6.6v2L12 6.9l-7.4 6.3v-2Z" fill="#8BDD52" opacity=".85"/>' + gloss('8.2', '8', '1.1', '1.6', '-24')),

  // Controles de áudio e envio — Soft Puff (antes ficavam no traço utilitário).
  play: svg(greenGrad('spPlay'), '<path d="M9 6.2c0-1.2 1.3-1.9 2.3-1.3l8.1 5.2c1 .6 1 2 0 2.6l-8.1 5.2c-1 .6-2.3-.1-2.3-1.3Z" fill="url(#spPlay)"/>' + gloss('11.6', '8.6', '1', '1.6', '-24'), 1),
  pause: svg(greenGrad('spPau'), '<rect x="6.6" y="5.2" width="4" height="13.6" rx="1.8" fill="url(#spPau)"/><rect x="13.4" y="5.2" width="4" height="13.6" rx="1.8" fill="url(#spPau)"/>' + gloss('8', '7.6', '0.7', '1.6'), 1),
  'skip-back': svg(greenGrad('spSkb'), '<path d="M19.2 6.9c0-1.2-1.4-1.9-2.3-1.2l-7.4 5.1c-.8.6-.8 1.9 0 2.5l7.4 5.1c1 .7 2.3 0 2.3-1.2Z" fill="url(#spSkb)"/><rect x="4.6" y="5.4" width="2.7" height="13.2" rx="1.35" fill="url(#spSkb)"/>' + gloss('13', '8.4', '0.9', '1.4', '-24'), 1),
  'skip-forward': svg(greenGrad('spSkf'), '<path d="M4.8 6.9c0-1.2 1.4-1.9 2.3-1.2l7.4 5.1c.8.6.8 1.9 0 2.5l-7.4 5.1c-1 .7-2.3 0-2.3-1.2Z" fill="url(#spSkf)"/><rect x="16.7" y="5.4" width="2.7" height="13.2" rx="1.35" fill="url(#spSkf)"/>' + gloss('8.6', '8.4', '0.9', '1.4', '-24'), 1),
  volume: svg(greenGrad('spVol'), '<path d="M11.2 4.4L6.9 8.2H4.4c-.9 0-1.6.7-1.6 1.6v4.4c0 .9.7 1.6 1.6 1.6h2.5l4.3 3.8c.7.6 1.6.1 1.6-.9V5.3c0-1-.9-1.5-1.6-.9Z" fill="url(#spVol)"/><path d="M15.4 9.4c1 1.4 1 3.8 0 5.2M18.2 7.4c1.9 2.5 1.9 6.7 0 9.2" stroke="#3DA92F" stroke-width="1.7" stroke-linecap="round" fill="none"/>' + gloss('8', '7.2', '0.8', '1.3', '-20'), 1),
  'rotate-ccw': svg(orangeGrad('spRot'), '<path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.3L4.6 8.9" stroke="#E87A14" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M4.2 4v5h5" stroke="#E87A14" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' + gloss('7.6', '8.2', '0.9', '1.3', '-20'), 1),
};

/** Mascote em Soft Puff (vetorial) — variante "portrait" para o canvas. */
export const mascotSoftSvg = `<svg viewBox="0 0 120 130" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="msc-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8BDD52"/><stop offset="1" stop-color="#3DA92F"/></linearGradient><linearGradient id="msc-belly" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D6F7A7"/><stop offset="1" stop-color="#A6EB34"/></linearGradient><linearGradient id="msc-crest" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8BDD52"/><stop offset="1" stop-color="#52C13F"/></linearGradient></defs><path d="M26 96c-10 2-17-4-16-12 1-7 8-10 14-8-4-4-4-11 1-14 6-3 12 0 14 5" fill="none" stroke="url(#msc-body)" stroke-width="7" stroke-linecap="round"/><path d="M60 8c-14 0-22 7-24 15-9 2-15 9-15 17 0 4 1.4 7.4 3.8 10-3 2.6-4.8 6.3-4.8 10.6 0 8.4 7.2 14.4 17.4 15.4 3 6.8 11 11.4 22.6 11.4 14 0 23.4-6.6 26.4-16 8.6-1.4 14.6-7.4 14.6-15.4 0-4.6-2-8.6-5.4-11.4 1-2.2 1.4-4.6 1.4-7.2C96.6 20.6 82 8 60 8Z" fill="url(#msc-body)"/><path d="M42 74c0 8 8 13 18 13s18-5 18-13v-9c0-3.3-2.7-6-6-6H48c-3.3 0-6 2.7-6 6Z" fill="url(#msc-belly)"/><circle cx="72" cy="38" r="10.5" fill="#FFFFFF"/><circle cx="72" cy="38" r="5" fill="#1D3B24"/><circle cx="74" cy="36" r="1.6" fill="#FFFFFF"/><circle cx="50" cy="40" r="7.5" fill="#FFFFFF"/><circle cx="50" cy="40" r="3.6" fill="#1D3B24"/><circle cx="51.6" cy="38.6" r="1.2" fill="#FFFFFF"/><path d="M58 52c2.6 2 6.6 2.2 9.4.6" stroke="#1D3B24" stroke-width="2" stroke-linecap="round" fill="none"/><ellipse cx="38" cy="30" rx="5" ry="8" fill="#FFFFFF" opacity=".35" transform="rotate(-20 38 30)"/><ellipse cx="80" cy="86" rx="7" ry="10" fill="#FFFFFF" opacity=".18"/><path d="M20 88c-6 1.4-9.6 5.4-9.2 10.6.4 4.8 5 7.8 10 6.8" stroke="#A6EB34" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M46 122h10M64 122h10" stroke="#2F8A24" stroke-width="6" stroke-linecap="round"/></svg>`;
