import { readdir, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

// Keep generated-v3 untouched: this pass changes RGB only, never geometry or alpha.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'mobile/assets/icons/talkito/generated-v3');
const outputDir = path.join(root, 'mobile/assets/icons/talkito/botanical-v7-reference-green');
const iconComponent = await readFile(path.join(root, 'mobile/src/components/TalkitoIcon.tsx'), 'utf8');
const illustratedType = iconComponent.split('export type TalkitoPngIconName =')[1]?.split('export type TalkitoActionIconName =')[0] ?? '';
const illustratedNames = new Set(Array.from(illustratedType.matchAll(/'([^']+)'/g), ([, name]) => name));

// Green shades sampled from the approved microphone reference; other accents
// remain anchored to mobile/src/theme/tokens.ts and design-tokens.ts.
export const palette = {
  brand: '#40C43F',
  greenLime: '#98E02A',
  greenMid: '#229736',
  ink: '#0F5225',
  cream: '#FAF8F5',
  words: '#7C4FE0',
  yellow: '#FFC800',
  sun: '#F59D1F',
  calendar: '#E87A14',
  blue: '#1CB0F6',
  red: '#FF4B4B',
  skin: '#DDAA86',
};

const semanticGroups = {
  sun: new Set(['streak-flame', 'lightbulb', 'lightning', 'bell', 'key', 'edit']),
  party: new Set(['party-popper', 'sparkles']),
  words: new Set(['brain', 'badge-power']),
  calendar: new Set(['calendar-desk', 'clock-timer', 'travel-suitcase']),
  info: new Set(['remote-laptop', 'badge-native', 'info', 'server', 'languages', 'search', 'copy', 'layers']),
  media: new Set(['play', 'pause', 'volume', 'skip-back', 'skip-forward']),
  danger: new Set(['alert-badge', 'trash', 'shield-alert', 'wifi-off', 'mic-off']),
  human: new Set(['user-round', 'users']),
  neutral: new Set(['chevron-left', 'chevron-right', 'chevron-down', 'arrow-right', 'close-x', 'log-out']),
};

function roleFor(name) {
  return Object.entries(semanticGroups).find(([, names]) => names.has(name))?.[0]
    ?? (illustratedNames.has(name) ? 'brand' : 'utility');
}

function rgbToHsl(r, g, b) {
  const rr = r / 255; const gg = g / 255; const bb = b / 255;
  const max = Math.max(rr, gg, bb); const min = Math.min(rr, gg, bb);
  const delta = max - min; const lightness = (max + min) / 2;
  if (!delta) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue;
  if (max === rr) hue = ((gg - bb) / delta) % 6;
  else if (max === gg) hue = (bb - rr) / delta + 2;
  else hue = (rr - gg) / delta + 4;
  return [((hue * 60) + 360) % 360, saturation, lightness];
}

function hslToRgb(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const segment = hue / 60;
  const x = chroma * (1 - Math.abs(segment % 2 - 1));
  const [r, g, b] = segment < 1 ? [chroma, x, 0]
    : segment < 2 ? [x, chroma, 0]
      : segment < 3 ? [0, chroma, x]
        : segment < 4 ? [0, x, chroma]
          : segment < 5 ? [x, 0, chroma] : [chroma, 0, x];
  const base = lightness - chroma / 2;
  return [r, g, b].map((channel) => Math.round((channel + base) * 255));
}

const paletteHsl = Object.fromEntries(Object.entries(palette).map(([name, hex]) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [name, rgbToHsl((value >> 16) & 255, (value >> 8) & 255, value & 255)];
}));
const saturationScale = {
  brand: 1,
  greenLime: 1,
  greenMid: 1,
  ink: 1,
  cream: 0.38,
  yellow: 0.96,
  sun: 0.94,
  words: 0.96,
  calendar: 0.92,
  blue: 0.96,
  red: 0.96,
  skin: 0.9,
};

function targetFor(hue, role) {
  const green = hue >= 65 && hue < 170;
  const cool = hue >= 170 && hue < 265;
  const violet = hue >= 265 && hue < 335;
  const yellow = hue >= 35 && hue < 65;
  if (role === 'human') {
    if (hue < 15 || hue >= 335) return 'calendar';
    if (hue < 65) return 'skin';
    return green ? 'brand' : 'ink';
  }
  if (role === 'sun') return yellow || green ? 'yellow' : 'sun';
  if (role === 'party') return hue < 28 || hue >= 335 ? 'sun' : yellow ? 'yellow' : green ? 'brand' : 'ink';
  if (role === 'words') return green ? 'brand' : yellow ? 'yellow' : 'words';
  if (role === 'calendar') return green ? 'brand' : yellow ? 'yellow' : cool || violet ? 'ink' : 'calendar';
  if (role === 'info') return green ? 'brand' : yellow ? 'yellow' : cool || violet ? 'blue' : 'sun';
  if (role === 'media') return 'blue';
  if (role === 'danger') return yellow ? 'yellow' : hue < 65 || hue >= 335 ? 'red' : 'ink';
  if (role === 'neutral') return 'ink';
  if (role === 'utility') return 'brand';
  return green ? 'brand' : yellow ? 'yellow' : cool || violet ? 'ink' : 'sun';
}

function greenShadeFor(hue, lightness, role) {
  if (lightness < 0.23) return 'ink';
  if (lightness < 0.4) return 'greenMid';
  if (hue >= 65 && hue < 105) return 'greenLime';
  if (role === 'utility' && hue >= 35 && hue < 65) return 'greenLime';
  if (hue >= 135 && hue < 170) return 'greenMid';
  return 'brand';
}

function harmonizePixel(r, g, b, role) {
  const [hue, saturation, lightness] = rgbToHsl(r, g, b);
  const max = Math.max(r, g, b) / 255;
  const spread = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  let target;
  let outputLightness = lightness;

  if (max > 0.83 && spread < 0.26) {
    target = 'cream';
  } else if (max < 0.34 && spread < 0.2) {
    target = 'ink';
  } else if (saturation < 0.13) {
    target = lightness > 0.62 ? 'cream' : 'ink';
  } else {
    target = targetFor(hue, role);
  }

  if (target === 'brand') target = greenShadeFor(hue, lightness, role);
  if (target === 'ink' && saturation > 0.18 && lightness > 0.27) {
    target = lightness > 0.42 ? 'brand' : 'greenMid';
  }

  const [targetHue, tokenSaturation] = paletteHsl[target];
  const outputSaturation = Math.min(0.93, tokenSaturation * saturationScale[target]);
  if (role === 'sun' && target === 'sun') outputLightness *= 0.8;
  // Keep all face bevels and gradients: a pixel's lightness is otherwise intact.
  return hslToRgb(targetHue, outputSaturation, outputLightness);
}

async function harmonizeFile(file) {
  const name = file.slice(0, -4);
  const source = path.join(sourceDir, file);
  const { data, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const role = roleFor(name);
  for (let index = 0; index < data.length; index += 4) {
    if (!data[index + 3]) continue;
    const [r, g, b] = harmonizePixel(data[index], data[index + 1], data[index + 2], role);
    data[index] = r;
    data[index + 1] = g;
    data[index + 2] = b;
  }
  await sharp(data, { raw: info }).png().toFile(path.join(outputDir, file));
}

await mkdir(outputDir, { recursive: true });
const files = (await readdir(sourceDir)).filter((file) => file.endsWith('.png')).sort();
for (const file of files) await harmonizeFile(file);
console.log(`Harmonized ${files.length} Talkito icons into ${outputDir}`);
