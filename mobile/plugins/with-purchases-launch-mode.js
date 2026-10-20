const { AndroidConfig, withAndroidManifest, withFinalizedMod } = require('@expo/config-plugins');

// A bank verification can background the app during checkout. singleTask cancels
// that purchase; singleTop preserves the activity and auth deep links.
module.exports = function withPurchasesLaunchMode(config) {
  // Expo 57's scheme plugins only recognize singleTask activities. Keep that
  // temporary value during their mods and apply singleTop after they finish.
  config = withAndroidManifest(config, (config) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(config.modResults);
    activity.$['android:launchMode'] = 'singleTask';
    return config;
  });
  return withFinalizedMod(config, ['android', async (config) => {
    const file = await AndroidConfig.Paths.getAndroidManifestAsync(config.modRequest.projectRoot);
    const manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(file);
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest);
    activity.$['android:launchMode'] = 'singleTop';
    await AndroidConfig.Manifest.writeAndroidManifestAsync(file, manifest);
    return config;
  }]);
};
