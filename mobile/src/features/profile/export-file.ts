export const LEARNING_EXPORT_MIME_TYPE = 'application/json';

export type ExportShareResult = 'presented' | 'cancelled';

export type TemporaryExportFile = {
  uri: string;
  write(content: string): void | Promise<void>;
  delete(): void | Promise<void>;
};

export type ExportFileAdapter = {
  createTemporaryFile(fileName: string): TemporaryExportFile;
  shareFile(uri: string, options: { mimeType: typeof LEARNING_EXPORT_MIME_TYPE; dialogTitle: string }): Promise<ExportShareResult>;
};

export async function exportLearningData(
  payload: unknown,
  adapter: ExportFileAdapter,
  options: { now?: () => Date; languageCode?: string } = {},
): Promise<{ status: ExportShareResult }> {
  const date = options.now?.() ?? new Date();
  const language = sanitizeFileSegment(options.languageCode) || 'sem-idioma';
  const file = adapter.createTemporaryFile(`ai-fluency-${language}-${date.toISOString().slice(0, 10)}.json`);
  try {
    await file.write(JSON.stringify(payload, null, 2));
    const status = await adapter.shareFile(file.uri, {
      mimeType: LEARNING_EXPORT_MIME_TYPE,
      dialogTitle: 'Exportar dados do Talkito',
    });
    return { status };
  } finally {
    try { await file.delete(); } catch { /* Cache cleanup must not turn a completed or cancelled system sheet into a false export error. */ }
  }
}

function sanitizeFileSegment(value: string | undefined) {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
}
