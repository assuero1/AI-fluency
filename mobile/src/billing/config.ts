export type BillingMode = 'test' | 'store';
type ConfigurationInput = {
  platform: string;
  debug: boolean;
  variant?: string;
  testKey?: string;
  androidKey?: string;
  iosKey?: string;
};
export type BillingConfiguration =
  | { status: 'ready'; platform: 'android' | 'ios'; mode: BillingMode; apiKey: string }
  | { status: 'unsupported' | 'missing-key' | 'invalid-key'; mode?: never };

export function resolveBillingConfiguration(input: ConfigurationInput): BillingConfiguration {
  if (input.platform !== 'android' && input.platform !== 'ios') return { status: 'unsupported' };
  const testKey = input.testKey?.trim();
  if (input.debug && input.variant !== 'production' && testKey?.startsWith('test_')) {
    return { status: 'ready', platform: input.platform, mode: 'test', apiKey: testKey };
  }
  const apiKey = (input.platform === 'android' ? input.androidKey : input.iosKey)?.trim();
  if (!apiKey) return { status: 'missing-key' };
  const prefix = input.platform === 'android' ? 'goog_' : 'appl_';
  if (!apiKey.startsWith(prefix) || apiKey.endsWith('_example')) return { status: 'invalid-key' };
  return { status: 'ready', platform: input.platform, mode: 'store', apiKey };
}
