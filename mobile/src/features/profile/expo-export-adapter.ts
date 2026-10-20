import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { type ExportFileAdapter } from './export-file';

export function createExpoExportAdapter(): ExportFileAdapter {
  return {
    createTemporaryFile(fileName) {
      const file = new File(Paths.cache, fileName);
      return {
        uri: file.uri,
        write(content) { file.write(content); },
        delete() {
          if (file.exists) file.delete();
        },
      };
    },
    async shareFile(uri, options) {
      if (!await Sharing.isAvailableAsync()) throw new Error('O compartilhamento de arquivos não está disponível neste aparelho.');
      await Sharing.shareAsync(uri, {
        dialogTitle: options.dialogTitle,
        mimeType: options.mimeType,
        UTI: 'public.json',
      });
      // The native sheet resolves both selection and dismissal without claiming
      // that a destination actually received the file.
      return 'presented';
    },
  };
}
