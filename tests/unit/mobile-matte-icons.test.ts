import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const catalog = readFileSync('mobile/src/features/probe/VisualFoundationGallery.tsx', 'utf8');
const component = readFileSync('mobile/src/components/TalkitoIcon.tsx', 'utf8');
const assetDirectory = 'mobile/assets/icons/talkito/botanical-v7-reference-green';
const previousDirectory = 'mobile/assets/icons/talkito/botanical-v6-vibrant';
const accentBaselineDirectory = 'mobile/assets/icons/talkito/botanical-v5-vivid';
const mutedDirectory = 'mobile/assets/icons/talkito/botanical-v4';
const originalDirectory = 'mobile/assets/icons/talkito/generated-v3';

function catalogNames(variable: string): string[] {
  const list = catalog.split(`const ${variable}:`)[1]?.split('];')[0] ?? '';
  return Array.from(list.matchAll(/'([^']+)'/g), ([, name]) => name);
}

function declaredNames(typeName: string): string[] {
  const declaration = component.split(`export type ${typeName} =`)[1]?.split(';')[0] ?? '';
  return Array.from(declaration.matchAll(/'([^']+)'/g), ([, name]) => name);
}

async function meanSaturation(directory: string, names: string[]): Promise<number> {
  let total = 0;
  let count = 0;
  for (const name of names) {
    const pixels = await sharp(`${directory}/${name}.png`).ensureAlpha().raw().toBuffer();
    for (let pixel = 0; pixel < pixels.length; pixel += 16) {
      if (pixels[pixel + 3] < 128) continue;
      const max = Math.max(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]);
      if (max < 30) continue;
      const min = Math.min(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]);
      total += (max - min) / max;
      count += 1;
    }
  }
  return total / count;
}

async function meanGreenSaturation(directory: string, names: string[]): Promise<number> {
  let total = 0;
  let count = 0;
  for (const name of names) {
    const pixels = await sharp(`${directory}/${name}.png`).ensureAlpha().raw().toBuffer();
    for (let pixel = 0; pixel < pixels.length; pixel += 16) {
      const [red, green, blue, alpha] = pixels.subarray(pixel, pixel + 4);
      if (alpha < 128 || green < red * 1.15 || green < blue * 1.1) continue;
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      total += (max - min) / max;
      count += 1;
    }
  }
  return total / count;
}

describe('Talkito illustrated icon catalog', () => {
  it('uses the approved generated family for every catalog and navigation icon', () => {
    const illustrated = catalogNames('pngIcons');
    const actions = catalogNames('actionIcons');
    expect(illustrated).toHaveLength(28);
    expect(actions).toHaveLength(33);

    const names = [...illustrated, ...actions];
    expect(new Set(names).size).toBe(61);
    for (const name of names) {
      expect(component, name).toContain(`botanical-v7-reference-green/${name}.png`);
      expect(existsSync(`${assetDirectory}/${name}.png`), name).toBe(true);
    }
    expect(component).not.toContain('softPuffSvg');
    expect(component).toContain('source={isPngIcon(name) ? pngSources[name] : actionSources[name]}');
  });

  it('keeps each generated icon square and transparent', async () => {
    const names = [...catalogNames('pngIcons'), ...catalogNames('actionIcons')];
    const metadata = await Promise.all(names.map((name) => sharp(`${assetDirectory}/${name}.png`).metadata()));
    for (let index = 0; index < names.length; index += 1) {
      expect(metadata[index]?.format, names[index]).toBe('png');
      expect(metadata[index]?.width, names[index]).toBe(512);
      expect(metadata[index]?.height, names[index]).toBe(512);
      expect(metadata[index]?.hasAlpha, names[index]).toBe(true);
    }
  });

  it('includes every available icon in the gallery and no blank artwork', async () => {
    const names = [...catalogNames('pngIcons'), ...catalogNames('actionIcons')];
    const declared = [...declaredNames('TalkitoPngIconName'), ...declaredNames('TalkitoActionIconName')];
    expect(new Set(names)).toEqual(new Set(declared));
    for (const name of names) {
      const stats = await sharp(`${assetDirectory}/${name}.png`).ensureAlpha().stats();
      expect(stats.channels[3].mean, name).toBeGreaterThan(5);
    }
  });

  it('preserves the exact silhouette and transparency of the approved drawings except the redesigned loader', async () => {
    const names = [...catalogNames('pngIcons'), ...catalogNames('actionIcons')].filter((name) => name !== 'loader');
    for (const name of names) {
      const original = await sharp(`${originalDirectory}/${name}.png`).ensureAlpha().raw().toBuffer();
      const harmonized = await sharp(`${assetDirectory}/${name}.png`).ensureAlpha().raw().toBuffer();
      expect(harmonized.length, name).toBe(original.length);
      let firstChangedAlpha = -1;
      for (let pixel = 3; pixel < original.length; pixel += 4) {
        if (harmonized[pixel] !== original[pixel]) {
          firstChangedAlpha = pixel / 4;
          break;
        }
      }
      expect(firstChangedAlpha, name).toBe(-1);
    }
  });

  it('keeps the spinning loader centered and free of a detached ground shadow', async () => {
    const { data, info } = await sharp(`${assetDirectory}/loader.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let left = info.width;
    let right = 0;
    let top = info.height;
    let bottom = 0;
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        if (data[(y * info.width + x) * info.channels + 3] < 32) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    expect(Math.abs((left + right) / 2 - (info.width - 1) / 2)).toBeLessThan(10);
    expect(Math.abs((top + bottom) / 2 - (info.height - 1) / 2)).toBeLessThan(10);
    expect(bottom).toBeLessThan(480);
  });

  it('restores the app’s vividness without returning to the multicolored original', async () => {
    const names = [...catalogNames('pngIcons'), ...catalogNames('actionIcons')];
    const [muted, vivid, original] = await Promise.all([
      meanSaturation(mutedDirectory, names),
      meanSaturation(assetDirectory, names),
      meanSaturation(originalDirectory, names),
    ]);
    expect(vivid).toBeGreaterThan(muted + 0.08);
    expect(vivid).toBeLessThan(original);
  });

  it('makes the yellow, red, and blue icon families visibly more vivid', async () => {
    const families = [
      ['streak-flame', 'lightbulb', 'lightning'],
      ['alert-badge', 'trash', 'shield-alert'],
      ['remote-laptop', 'badge-native', 'info', 'play', 'pause'],
    ];
    for (const names of families) {
      const [previous, current] = await Promise.all([
        meanSaturation(accentBaselineDirectory, names),
        meanSaturation(assetDirectory, names),
      ]);
      expect(current, names.join(', ')).toBeGreaterThan(previous + 0.08);
    }
  });

  it('uses the approved microphone green ramp across the whole catalog', async () => {
    const names = [...catalogNames('pngIcons'), ...catalogNames('actionIcons')];
    const [previous, current] = await Promise.all([
      meanGreenSaturation(previousDirectory, names),
      meanGreenSaturation(assetDirectory, names),
    ]);
    expect(current).toBeGreaterThan(previous + 0.1);

    const original = await sharp(`${originalDirectory}/microphone.png`).ensureAlpha().raw().toBuffer();
    const currentMicrophone = await sharp(`${assetDirectory}/microphone.png`).ensureAlpha().raw().toBuffer();
    for (const [x, y] of [[240, 295], [210, 420], [330, 170], [180, 240]]) {
      const pixel = (y * 512 + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        expect(Math.abs(currentMicrophone[pixel + channel] - original[pixel + channel])).toBeLessThanOrEqual(4);
      }
    }
  });

  it('does not recolor the red, blue, or yellow accents', async () => {
    const names = [...catalogNames('pngIcons'), ...catalogNames('actionIcons')];
    for (const name of names) {
      const previous = await sharp(`${previousDirectory}/${name}.png`).ensureAlpha().raw().toBuffer();
      const current = await sharp(`${assetDirectory}/${name}.png`).ensureAlpha().raw().toBuffer();
      let firstChangedAccent = -1;
      for (let pixel = 0; pixel < previous.length; pixel += 4) {
        const [red, green, blue, alpha] = previous.subarray(pixel, pixel + 4);
        if (alpha < 128) continue;
        const isRed = red > green * 1.25 && red > blue * 1.25;
        const isBlue = blue > red * 1.25 && blue > green * 1.1;
        const isYellow = red > blue * 1.6 && green > blue * 1.6 && red / green > 0.75;
        if (!isRed && !isBlue && !isYellow) continue;
        if (current[pixel] !== red || current[pixel + 1] !== green || current[pixel + 2] !== blue) {
          firstChangedAccent = pixel / 4;
          break;
        }
      }
      expect(firstChangedAccent, name).toBe(-1);
    }
  });
});
