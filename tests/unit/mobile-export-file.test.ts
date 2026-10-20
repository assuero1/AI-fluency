import { describe, expect, it, vi } from 'vitest';

import { exportLearningData, type ExportFileAdapter } from '../../mobile/src/features/profile/export-file';

function adapter(result: 'presented' | 'cancelled' = 'presented') {
  const writes: Array<{ fileName: string; content: string }> = [];
  const shared: Array<{ uri: string; mimeType: string }> = [];
  const deleted: string[] = [];
  const value: ExportFileAdapter = {
    createTemporaryFile(fileName) {
      return {
        uri: `file:///cache/${fileName}`,
        write(content) { writes.push({ fileName, content }); },
        delete() { deleted.push(fileName); },
      };
    },
    async shareFile(uri, options) {
      shared.push({ uri, mimeType: options.mimeType });
      return result;
    },
  };
  return { value, writes, shared, deleted };
}

describe('mobile learning data file export', () => {
  it('writes the original schema to a .json file and shares its URI as application/json', async () => {
    const payload = { schemaVersion: 1, words: [{ id: 'test-word', text: 'hello' }] };
    const fixture = adapter();

    const result = await exportLearningData(payload, fixture.value, { languageCode: 'pt-BR', now: () => new Date('2026-09-13T12:34:56Z') });

    expect(JSON.parse(fixture.writes[0].content)).toEqual(payload);
    expect(fixture.writes[0].fileName).toBe('ai-fluency-pt-br-2026-09-13.json');
    expect(fixture.shared).toEqual([{ uri: `file:///cache/${fixture.writes[0].fileName}`, mimeType: 'application/json' }]);
    expect(fixture.shared[0].uri.startsWith('file:')).toBe(true);
    expect(result).toEqual({ status: 'presented' });
    expect(fixture.deleted).toEqual([fixture.writes[0].fileName]);
  });

  it('uses the same fallback and sanitization as the W export', async () => {
    const fixture = adapter();
    await exportLearningData({}, fixture.value, { now: () => new Date('2026-07-10T12:00:00Z') });
    expect(fixture.writes[0].fileName).toBe('ai-fluency-sem-idioma-2026-07-10.json');
  });

  it('treats picker cancellation as neutral and still removes the temporary file', async () => {
    const fixture = adapter('cancelled');

    await expect(exportLearningData({ schemaVersion: 1 }, fixture.value)).resolves.toEqual({ status: 'cancelled' });
    expect(fixture.deleted).toHaveLength(1);
  });

  it('cleans up after a sharing failure and propagates the real error', async () => {
    const fixture = adapter();
    fixture.value.shareFile = vi.fn(async () => { throw new Error('share unavailable'); });

    await expect(exportLearningData({ schemaVersion: 1 }, fixture.value)).rejects.toThrow('share unavailable');
    expect(fixture.deleted).toHaveLength(1);
  });

  it('does not report a false export failure when only temporary cleanup fails', async () => {
    const fixture = adapter('cancelled');
    fixture.value.createTemporaryFile = (fileName) => ({
      uri: `file:///cache/${fileName}`,
      write() {},
      delete() { throw new Error('cache cleanup failed'); },
    });

    await expect(exportLearningData({ schemaVersion: 1 }, fixture.value)).resolves.toEqual({ status: 'cancelled' });
  });
});
