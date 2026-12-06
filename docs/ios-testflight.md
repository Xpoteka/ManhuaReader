# iOS and TestFlight

The iOS app is built by GitHub Actions on a macOS runner ([.github/workflows/ios.yml](../.github/workflows/ios.yml)) and uploaded to App Store Connect, where TestFlight offers it to your devices. It runs on every published release, and by hand from **Actions › iOS build to TestFlight › Run workflow**. Without the secrets below it only checks that the app compiles.

## One-time setup (owner)

1. **Apple Developer Program**: enroll at [developer.apple.com/programs](https://developer.apple.com/programs/) (99 USD a year).
2. **App ID**: at [Certificates, Identifiers & Profiles › Identifiers](https://developer.apple.com/account/resources/identifiers/list), add an App ID with the bundle ID `com.xpoteka.manhuareader`.
3. **App record**: in [App Store Connect › Apps](https://appstoreconnect.apple.com/apps), **+ › New App**: platform iOS, name "ManhuaReader" (must be unique on the App Store; add a word if it's taken), bundle ID `com.xpoteka.manhuareader`, SKU `manhuareader`.
4. **API key** for uploads: [App Store Connect › Users and Access › Integrations › App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api), **Generate API Key**, access **Admin**. (An App Manager key can build the archive but not sign it for the App Store: `xcodebuild -exportArchive` fails with *Cloud signing permission error*, because only Admin keys may use the cloud-managed distribution certificate.) Note the **Issuer ID** and **Key ID**, and download the `.p8` file (only possible once).
5. **Repository secrets** (GitHub: **Settings › Secrets and variables › Actions**):

   | Secret | Value |
   | --- | --- |
   | `APPLE_TEAM_ID` | Team ID from [developer.apple.com › Membership details](https://developer.apple.com/account#MembershipDetailsCard) |
   | `ASC_KEY_ID` | The key ID |
   | `ASC_ISSUER_ID` | The issuer ID |
   | `ASC_KEY_P8_BASE64` | `base64 -i AuthKey_XXXX.p8` (one line) |

6. Run the workflow. After Apple processes the build (10 to 30 minutes) it appears under **TestFlight** in App Store Connect.
7. **TestFlight › Internal Testing**: create a group, add yourself (your Apple ID must be a user of the App Store Connect team) and turn on automatic distribution. Install the **TestFlight** app on the iPhone/iPad and accept the invitation.

**Signing**: each run creates its own Apple Distribution certificate and App Store provisioning profile through the API key, signs the upload with them, and revokes both at the end (the workflow's last step). Xcode's cloud-managed certificate is not used, because App Store Connect rejected its signatures (ITMS-90035 *Invalid Signature*). Revoking a distribution certificate does not affect builds already in TestFlight or the App Store. The archive before that is signed by Xcode's automatic development signing, which makes a new Apple Development certificate on each (fresh) runner; the last step revokes that one too, found by its fingerprint in the runner's keychain, because Apple allows only a few and signing then fails with *Your account has reached the maximum number of certificates*. If a run is cancelled before that step, delete the leftover "ManhuaReader CI …" profile and certificates (and Apple Development certificates "Created via API") at [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list).

Internal testers get each build without Apple's review. A TestFlight build expires after 90 days; each release uploads a new one. The build number is the workflow run number.

The first upload may ask for **export compliance**: the app declares it uses no non-exempt encryption (`ITSAppUsesNonExemptEncryption = false`), so nothing to do.

## Building on the Mac with Xcode

```bash
npm ci
npx expo prebuild -p ios
open ios/ManhuaReader.xcworkspace
```

Pick your team under **Signing & Capabilities**, then **Product › Archive › Distribute App › TestFlight & App Store**. `npx expo run:ios --device` installs a development build on a connected iPhone.

## Notes

- The app allows `http://` connections (App Transport Security exception) and asks once for **Local Network** access, which it needs to reach the ManhuaReader server on your home network. If you tapped *Don't Allow*, turn it on in **Settings › ManhuaReader › Local Network**.
