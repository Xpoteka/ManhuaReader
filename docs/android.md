# Android

Each release has an APK built by GitHub Actions (`ManhuaReader-X.Y.Z.apk`). Install it on the phone and allow installs from that source when Android asks. Newer APKs install over older ones and keep your downloads and settings.

The app allows plain `http://` connections, because the ManhuaReader server usually runs without HTTPS on a home network.

## Signing key

Without a key of your own, releases are signed with the React Native template's shared debug key. That works and updates install over each other, but the key is public. To sign with your own key:

1. Create a key once (keep the file and password safe; losing them means reinstalling the app):

   ```bash
   keytool -genkeypair -keystore manhuareader.jks -storetype PKCS12 -alias manhuareader \
     -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=ManhuaReader"
   ```

2. In the repository: **Settings › Secrets and variables › Actions › New repository secret**:
   - `ANDROID_KEYSTORE_BASE64`: the output of `base64 -i manhuareader.jks` (one line: `base64 -w0` on Linux)
   - `ANDROID_KEYSTORE_PASSWORD`: the password
   - `ANDROID_KEY_ALIAS`: `manhuareader`

The next release is signed with it. Because the signature changes once, uninstall the old app before installing that release (downloads are lost; reading progress is on the server).

## Building yourself

```bash
npm ci
npx expo prebuild -p android
cd android && ./gradlew assembleRelease   # android/app/build/outputs/apk/release/app-release.apk
```

Or `npx expo run:android` with a phone connected (USB debugging) for a development build.
