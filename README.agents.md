# Install and work on Banana TV with an agent

Use this guide to build the current checkout, install it on an explicitly selected target, and verify the requested behavior. Banana TV is an application on the existing Android firmware. Installing it does not replace the OS or take over Home.

## Inspect the checkout and choose the task

1. Read [AGENTS.md](AGENTS.md). Run `git status --short --branch` in this repository. Preserve existing changes. Use an existing checkout rather than cloning a second copy.
2. For a new checkout, clone `https://github.com/sogud/banana-tv.git` into the location approved by the owner. Read `apps/tv/build.gradle` for the checked-out version and build options. Historical release APKs can have different package identities and capabilities.
3. Choose one task: documentation, emulator development, or physical-TV installation. Resolve the intended device and installation scope before writing to a device. A request to install does not authorize rebooting, firmware changes, system-package cleanup or a default-Home switch.

Keep device addresses, pairing links, subscriptions, keys and captures in ignored local storage. Public examples use placeholders. Existing project `data/` and `tmp/` paths are ignored; keep permanent documentation in the repository's normal documentation files.

## Prepare the Android toolchain

Use JDK 17, Android SDK Platform 35, Build Tools 34.0.0 and Platform Tools. The Gradle wrapper supplies the repository's Gradle version. Reuse installed tools. If SDK packages are missing, obtain the owner's acceptance of the Android SDK terms before accepting them on their behalf.

Set paths to the actual installations, then inspect the tools:

```sh
export JAVA_HOME="/absolute/path/to/jdk-17"
export ANDROID_HOME="/absolute/path/to/android-sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
java -version
adb version
```

The target needs Android 9, API 28, or newer. Build SDK 35 does not require Android 35 on the TV. Match any native runtime component to the device's actual ABI.

## Build for the selected target

Run commands from the repository root. For an ordinary TV build with no embedded subscriptions:

```sh
./gradlew --no-daemon :tv:assembleDebug \
  -PsubscriptionsConfig=banana-tv.config.example.json
```

For a separate emulator installation:

```sh
./gradlew --no-daemon :tv:assembleDebug -PmediaFixture=true \
  -PsubscriptionsConfig=banana-tv.config.example.json
```

The ordinary application ID is `com.sogud.bananatv`. The emulator build above uses `com.sogud.bananatv.mediatest`; its Java activity remains `com.sogud.bananatv.MainActivity`. Both commands write `apps/tv/build/outputs/apk/debug/tv-debug.apk`, so record which command produced the APK before installing it.

The explicit empty example prevents an ignored local `banana-tv.config.json` from entering the APK. For an authorized private build, use the owner's local file as described in [subscription setup](docs/subscriptions.md#编译时预填订阅). An embedded address is extractable from the APK. Keep private builds out of public releases.

Use the default source backend. `-PindependentSources` selects experimental implementations and is not part of ordinary installation. Release signing and Guard builds are separate tasks; follow [build and signing](README.md#build) and [Guard setup](docs/install.md#guard-build) only when needed. Keep third-party license notices intact.

Continue when the selected build succeeds and the APK exists. This establishes a build result, not device acceptance.

## Select and inspect the device

Reuse an existing TV emulator when available. List AVDs with `emulator -list-avds`; start the chosen one with `emulator -avd AVD_NAME`. Use an Android TV image rather than a phone image. Keep existing emulator data and snapshots.

For a physical TV, first read [connection and recovery](docs/install.md). Ask the owner to enable its supported debugging method and accept authorization. If the TV explicitly exposes legacy network ADB, connect with `adb -P SERVER_PORT connect TV_IP:5555`. Use the actual pairing method and port on other firmware.

Set task-specific variables after confirming the target. Replace every placeholder:

```sh
BANANA_ADB_PORT=5037
BANANA_SERIAL="DEVICE_SERIAL"
BANANA_PACKAGE="com.sogud.bananatv"
BANANA_APK="apps/tv/build/outputs/apk/debug/tv-debug.apk"
adb -P "$BANANA_ADB_PORT" devices -l
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" get-state
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell getprop ro.product.model
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell getprop ro.build.version.sdk
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell getprop ro.build.display.id
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell getprop ro.product.cpu.abilist
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell pm path "$BANANA_PACKAGE"
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME
```

For the emulator build, set `BANANA_PACKAGE=com.sogud.bananatv.mediatest`. Select the serial returned by the chosen server. Keep `-P` and `-s` on every device command. Do not select the first listed device or restart a shared ADB server to fix a target-specific problem.

## Install without losing data

1. Inspect the APK's application ID with `"$ANDROID_HOME/cmdline-tools/latest/bin/apkanalyzer" manifest application-id "$BANANA_APK"`. If Command-line Tools is installed under another version directory, use that path. Confirm it matches `BANANA_PACKAGE`.
2. Inspect the candidate certificate with `"$ANDROID_HOME/build-tools/34.0.0/apksigner" verify --print-certs "$BANANA_APK"`.
3. If the package is already installed, inspect it with `adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell dumpsys package "$BANANA_PACKAGE"`. Pull its base APK from the path returned by `pm path` into ignored local storage. Record its version and compare its certificate with the candidate. Keep the previous APK available for recovery. APK replacement alone does not back up preferences.
4. If the identity and certificate match, install and launch:

```sh
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" install -r "$BANANA_APK"
adb -P "$BANANA_ADB_PORT" -s "$BANANA_SERIAL" shell am start -W -n "$BANANA_PACKAGE/com.sogud.bananatv.MainActivity"
```

If no package was installed, record that this is a fresh installation. After installation, inspect the package again and compare the installed base APK's hash with the candidate using the host's SHA-256 tool. Confirm the intended version is running. A signature mismatch requires the matching key; uninstalling or clearing data requires separate owner authorization.

## Configure and use the app

- Open **影视 → 设置 → 来源配置 → 扫码配置来源** to enter a TVBox or CatVod configuration from a phone on the same LAN. Use **添加来源** for TV entry. An empty public build is expected to show no library until configured.
- Enable providers in **影视 → 设置 → 内容来源**. Resume from **首页** or browse the full history in **最近播放**. Follow [source formats and troubleshooting](docs/subscriptions.md) for `sites`, script components, and the current `urls` and `lives` limits.
- Open **控制中心 → 设置 → 壁纸** to select a static image. **上传壁纸** opens temporary phone pairing. Main-screen phone configuration and film-source phone configuration are separate sessions. Keep QR codes and token URLs out of public captures.

For layout, folders, appearance and screen savers, use [features and controls](docs/features.md). For film playback, use [player controls](docs/media-center.md#playback-controls). Installing a script runtime is a separate step described under [runtime components](docs/media-center.md#runtime-components).

## Verify the requested behavior

For a normal installation, confirm the Home screen renders, directional focus moves, a settings panel opens and closes, and an installed app launches. Check only the additional behavior the task changed. Configure content only within the owner's authorized scope.

For playback, verify an actual rendered picture, progressing playback, sound, and the requested remote operation. On a TV, ask for physical picture and sound confirmation when ADB cannot capture the hardware video layer. An empty screenshot, loaded poster, successful HTTP request or running player timer alone is insufficient.

Leave default Home unchanged during trial installation. Follow [Home setup and recovery](docs/install.md#3-optional-home-compatibility) only when a switch is requested. Test physical Home, boot and wake separately; request reboot authorization before a restart.

Use existing checks only when they cover an unresolved behavior. [Media emulator checks](docs/media-center.md#focused-emulator-check) require a disposable emulator and may replace fixture configuration; do not run them on the owner's configured instance. Do not add test files or new verification tools unless explicitly requested. Build once after related code changes, then repeat only for a relevant change or failure. Documentation-only work needs link and diff checks, not an APK build.

## Work on the documentation site

The website reads the allowlisted guides in `docs/`; `site/.vitepress/config.mjs` owns navigation. Application behavior stays in the app, not in website mockups. To preview documentation when needed:

```sh
cd site
npm ci
npm run dev -- --port 5177
```

Reuse installed dependencies and an existing project preview when available. If the port is occupied, inspect its owner and choose a free port rather than stopping another task. `npm run build` checks the static site when a site build is needed. Only the project owner's publish request authorizes deploying the site or releasing an APK.

## Resolve common setup problems

| Problem | Action |
| --- | --- |
| Wrong Java version or missing SDK | Correct `JAVA_HOME` and `ANDROID_HOME`; install only the missing required packages after license approval. |
| Dependency download fails | Check access to Google Maven, Maven Central and the Gradle distribution. Preserve TLS verification; do not silently replace dependencies or repositories. |
| Device is `unauthorized`, `offline`, or unreachable | Check the selected server and serial, TV debugging, authorization prompt and current network address. A TV reboot can turn network debugging off. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Recover the original signing key and rebuild. Preserve the existing installation. |
| App launches but Home still opens the stock launcher | Installation is complete only in trial mode. Default-Home routing needs its own requested setup and verification. |
| Library is empty or a source fails | Follow [source troubleshooting](docs/subscriptions.md#更新配置与播放失败); distinguish recent-history emptiness, config download, script compatibility and video reachability. |
| Emulator works but the TV does not | Inspect the TV's ABI, decoder, firmware and network. Keep emulator acceptance separate from TV acceptance. |

## Finish the task

Report the build mode, package and version, selected target, whether subscriptions were empty or embedded, observed behavior and any unresolved failure. Keep actual private addresses and tokens out of shared reports. State separately whether changes were committed, pushed or deployed. Commit, push and publication require an explicit request.
