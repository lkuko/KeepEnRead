const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

module.exports = function withBackupRules(config) {
  return withAndroidManifest(config, mod => {
    const attrs = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults).$;
    attrs['android:allowBackup'] = 'false';
    attrs['android:fullBackupContent'] = 'false';
    attrs['android:dataExtractionRules'] = '@xml/leafpick_extraction_rules';
    return mod;
  });
};
