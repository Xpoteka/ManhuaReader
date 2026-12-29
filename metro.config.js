// Metro with NativeWind: Tailwind classes (src/global.css) for web, Android and iOS.
const path = require('node:path');

const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);

// The app's own compiled components draw again when the language changes (src/shared/i18n/compilerRuntime.js).
const src = path.join(__dirname, 'src') + path.sep;
const runtime = path.join(src, 'shared/i18n/compilerRuntime.js');
const before = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === 'react/compiler-runtime' && context.originModulePath.startsWith(src) && context.originModulePath !== runtime) return { type: 'sourceFile', filePath: runtime };
  return (before ?? context.resolveRequest)(context, name, platform);
};

module.exports = withNativeWind(config, { input: './src/global.css', inlineRem: 16 });
