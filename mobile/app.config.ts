import type { ConfigContext, ExpoConfig } from 'expo/config';

type AppVariant = 'development' | 'preview' | 'production';

function appVariant(): AppVariant {
  const value = process.env.APP_VARIANT;
  if (value === 'preview' || value === 'production') return value;
  return 'development';
}

function productionIosIdentifier(): string {
  const name = 'IOS_BUNDLE_IDENTIFIER';
  const value = process.env[name]?.trim();
  return value || 'com.talkito.app';
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const variant = appVariant();
  const production = variant === 'production';
  if (production && process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') !== 'https://talkito-mu.vercel.app') {
    throw new Error('Build de produção exige EXPO_PUBLIC_API_URL=https://talkito-mu.vercel.app. Não use o endereço local de desenvolvimento.');
  }
  if (process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY?.trim().startsWith('test_')
    || process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY?.trim().startsWith('test_')) {
    throw new Error('Use EXPO_PUBLIC_REVENUECAT_TEST_API_KEY apenas em debug; as chaves de loja devem ser goog_ ou appl_.');
  }
  const preview = variant === 'preview';
  const suffix = production ? '' : preview ? ' Preview' : ' Dev';
  const schemeSuffix = production ? '' : preview ? '-preview' : '-dev';

  return {
    ...config,
    name: `Talkito${suffix}`,
    slug: 'talkito-mobile',
    version: '0.1.0',
    orientation: 'portrait',
    scheme: `talkito${schemeSuffix}`,
    userInterfaceStyle: 'automatic',
    icon: './assets/images/talkito-launcher-v6.png',
    ios: {
      ...config.ios,
      icon: './assets/images/talkito-launcher-v6.png',
      bundleIdentifier: production
        ? productionIosIdentifier()
        : `com.talkito.mobile.${variant}`,
      supportsTablet: false,
      config: {
        ...config.ios?.config,
        usesNonExemptEncryption: false,
      },
    },
    android: {
      ...config.android,
      adaptiveIcon: {
        foregroundImage: './assets/images/talkito-adaptive-v6.png',
        backgroundColor: '#FFF8E8',
      },
      package: production ? 'com.talkito.app' : `com.talkito.mobile.${variant}`,
      predictiveBackGestureEnabled: true,
      softwareKeyboardLayoutMode: 'resize',
    },
    plugins: [
      ['expo-build-properties', { ios: { enableSceneSupport: true } }],
      'expo-router',
      'expo-dev-client',
      'expo-asset',
      'expo-image',
      'expo-web-browser',
      './plugins/with-purchases-launch-mode',
      ...(production ? [] : ['./plugins/with-cleartext-traffic']),
      [
        'expo-splash-screen',
        {
          backgroundColor: '#FFF8E8',
          image: './assets/images/mascot-illustrated-v4.png',
          imageWidth: 128,
        },
      ],
      [
        'expo-audio',
        {
          microphonePermission: 'Permita que o Talkito use o microfone durante o treino de pronúncia.',
          enableBackgroundPlayback: false,
          enableBackgroundRecording: false,
        },
      ],
      [
        'expo-secure-store',
        {
          configureAndroidBackup: true,
        },
      ],
      [
        'expo-speech-recognition',
        {
          microphonePermission: 'Permita que o Talkito use o microfone para transformar sua fala em texto.',
          speechRecognitionPermission: 'Permita que o Talkito reconheça sua fala durante os exercícios.',
          androidSpeechServicePackages: ['com.google.android.googlequicksearchbox'],
        },
      ],
      [
        'expo-notifications',
        {
          color: '#58CC02',
          defaultChannel: 'practice-reminders',
        },
      ],
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
    },
    extra: {
      ...config.extra,
      appVariant: variant,
    },
  };
};
