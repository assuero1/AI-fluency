import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const flow = fs.readFileSync(path.resolve(import.meta.dirname, '../../mobile/.maestro/parity-words.yaml'), 'utf8');
const fixture = fs.readFileSync(path.resolve(import.meta.dirname, '../../scripts/qa-fixture.mjs'), 'utf8');

describe('Task 12 words device contract', () => {
  it('creates at least 21 visible words for the QA profile', () => {
    expect(fixture).toContain('QA_PAGINATION_WORD_COUNT = 19');
    expect(fixture).toContain('qa-pagination-');
  });

  it('proves pagination before narrowing the list to the one fixture search result', () => {
    const next = flow.indexOf('- tapOn: "Próxima"');
    const pageTwo = flow.indexOf('visible: "Página 2 de 2"');
    const search = flow.indexOf('- inputText: "fixture"');
    expect(next).toBeGreaterThan(0);
    expect(pageTwo).toBeGreaterThan(next);
    expect(search).toBeGreaterThan(pageTwo);
    expect(flow.slice(search)).not.toContain('- assertVisible: "Próxima"');
    expect(flow.slice(search)).not.toContain('- assertVisible: "Anterior"');
  });
});
