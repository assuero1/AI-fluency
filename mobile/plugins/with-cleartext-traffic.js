const { withAndroidManifest } = require('@expo/config-plugins');

// Android (API 28+) bloqueia http:// por padrão e o SDK 57 não expõe o campo
// usesCleartextTraffic na config; o preview aponta EXPO_PUBLIC_API_URL para um
// IP LAN (http://), então o atributo precisa ser injetado no manifest direto.
module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (config) => {
    const application = config.modResults.manifest.application[0];
    application.$['android:usesCleartextTraffic'] = 'true';
    return config;
  });
};
