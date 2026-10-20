import * as ExpoCrypto from 'expo-crypto';
import { Platform } from 'react-native';

// Supabase uses WebCrypto for PKCE. Hermes needs native randomness and SHA-256;
// otherwise auth-js silently falls back to Math.random and a plain challenge.
if (Platform.OS !== 'web') {
  const crypto = globalThis.crypto ?? {} as Crypto;
  if (!crypto.getRandomValues) {
    crypto.getRandomValues = ((array: ArrayBufferView) => {
      ExpoCrypto.getRandomValues(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
      return array;
    }) as Crypto['getRandomValues'];
  }
  if (!crypto.subtle) {
    Object.defineProperty(crypto, 'subtle', { configurable: true, value: {
      digest: async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
        const name = typeof algorithm === 'string' ? algorithm : algorithm.name;
        if (name !== 'SHA-256') throw new Error('Unsupported auth digest algorithm.');
        return ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, data);
      },
    } as SubtleCrypto });
  }
  if (!globalThis.crypto) globalThis.crypto = crypto;
}
