<div align="center">
<img src="apps/tv/src/main/res/drawable-nodpi/banana_logo.png" width="80" alt="Banana TV icon">

# Banana TV

**A quieter home for your Android TV.**

Chinese menus, an adjustable dock, adaptive wallpapers and a matching screen saver.<br>
Native Android. Open source. Built for the remote.

[Build current source](#build) · [Legacy v0.1.11](https://github.com/sogud/banana-tv/releases/tag/v0.1.11) · [Install](#install) · [Agent guide](README.agents.md) · [中文](README.zh-CN.md)

<img src="docs/images/home-preview.svg" width="880" alt="Layout illustration with a clock, settings controls and four demo app tiles">

<sub>Layout illustration with demo apps, not a TV screenshot. The current interface is Chinese.</sub>
[Documentation](docs/quick-start.md) · [Subscriptions](docs/subscriptions.md) · [Features](docs/features.md)

</div>

## Workspace

The pnpm workspace contains the Web/PWA client in `apps/web`, Android TV in `apps/tv` and Banana Server in `apps/server`. Shared code lives under `packages`. See the [signed source bundle](packages/sources/README.md) for distribution and update behavior.

Use Node 24 and pnpm 11. Run `pnpm install --frozen-lockfile --ignore-scripts`, then `pnpm start` or `pnpm build:tv`. The TV debug build uses the example subscription configuration.

## What you get in v0.1.11

- **Your apps, up front.** Four editable shortcuts, plus an installed-app grid. Adjust the dock from 75% to 110% (default 90%). Tiles have no visible name captions; accessibility labels remain.
- **A quiet home screen.** No sponsored rows, account login or recommendations to dismiss inside Banana TV.
- **Moving backgrounds.** Five native gradient styles change with the local date and time, alongside a muted local video loop, four stills and an idle screen saver. The included film animation is from Blender's *Spring*.
- **Made for the remote.** Spring-like focus/press animation, wallpaper-tinted panels, and shortcuts to inputs, network and TV settings. Motion follows Android's animation setting and can be switched off.
- **Optional system integration.** Default Home, a recoverable Home compatibility service, Android screen saver integration and a small, firmware-checked settings allowlist. [Setup and recovery](docs/install.md).
- **Weather when you want it.** Enable automatic IP-based city lookup, or search for a city. A small glyph and temperature appear beside the clock; failed or old readings are marked. Weather is off by default.
- **Your remote shortcuts.** Assign supported shortcut/media keys to installed apps through the optional accessibility service. Power, audio, voice, Home, Back, navigation and typing keys keep their original behavior. Manufacturer keys may never reach Android apps.
- **Less clutter.** Hide unwanted apps or open the TV's app-management screen. Hiding does not uninstall packages.
- **Local preferences.** No login or analytics SDK. Optional weather contacts Open-Meteo and, in automatic mode, ipwho.is. It sends coarse city coordinates; it does not request GPS access. [Weather and privacy](docs/install.md#weather).

**v0.1.11 is the first public preview.** It runs on the TV's existing Android firmware. It does not include a film catalog, streaming subscriptions, TVBox sources, or an in-app player. See [current limits](#compatibility-and-limits).

## Source preview: 0.1.12-dev

The current source uses `com.sogud.bananatv` for its Java namespace, application ID and components. It installs as a new app; earlier package data, permissions, Home selection and screen saver setup are not migrated.

The current source reimplements [Aerial](https://github.com/pengchujin/aerial-tv)'s launcher features in Java and Android Views: tile ordering, five-column layout, optional names/clock/focus outline, pinned inputs, volume controls, a local settings PIN and temporary QR phone setup for photos and custom icons. Wallpapers add eight offline photographs, eight light-field presets, opt-in Bing daily pictures and app colors. Screen savers add aerial streaming with timed captions, moving photos and a moving clock.

Long-press Back on Home for [full-screen wallpaper viewing](docs/wallpaper-peek.md). Open **设置 → 壁纸 → 上传壁纸** to upload a JPG, PNG or WebP picture from a phone on the same LAN (20 MB maximum). Uploads are saved on the TV and selected automatically.

The source supports [in-app updates](docs/updates.md) with configurable HTTPS feeds, APK mirror fallback, hash/signature checks and system-confirmed installation. Automatic checks run at most daily. Domestic hosting is not deployed yet; the default falls back to GitHub. Bing downloads are opt-in and aerial streams run only when selected. Phone setup stays on the LAN.

The unreleased source adds a native [media center](docs/media-center.md): a unified library, cross-source search, configurable API mirrors, QR phone setup, daily configuration refresh, Media3 playback and resume. **Without a local build configuration, the APK contains no subscriptions.** Add one at runtime in **影视 → 设置 → 来源配置**, using TV entry or a phone QR code. Private builds can read `banana-tv.config.json` automatically; see [subscription setup](docs/subscriptions.md). Use the empty example explicitly for public builds. Full offline catalogs remain available through [catalog setup](docs/source-catalog.md). Upstream configurations such as [qist/tvbox](https://github.com/qist/tvbox) are user-supplied; compatibility and availability vary. Private development directly reuses the existing JAR, JavaScript and Python runtimes. The completed independent HTTP transport remains in use; experimental replacements are excluded from the default build. The runtime is not GPL-free.

On paired devices, enter a PIN to switch to Banana mode. Use 退出模式 to lock it again. Web filters apply to the catalog. TV filters apply to loaded titles.

Provider subcategories are available below the shared categories. Catalog results and posters have bounded disk caches; opening the library shows cached results during refresh, and a failed refresh keeps them available.

These changes are not in the v0.1.11 download. [Media licenses](WALLPAPERS.md).

## Desktop preview

The [macOS desktop app](desktop/README.md) uses MyGo and MoeJS. Add your own M3U subscriptions, open video links, or install a local JavaScript source plugin.

## Banana Server

Pair the [Web and Android TV clients](apps/server/README.md) with Banana Server to search sources and share favorites and playback progress. On TV, open **影视**. The existing local library remains available.

## Install

You need Android 9 / API 28 or newer, a computer on the same private network, and ADB access enabled on the TV.

1. [Build the current source](#build). These commands target that build, not the legacy v0.1.11 APK.
2. Enable the TV's developer options and network debugging. Accept its authorization prompt. These examples use legacy ADB port 5555; use your TV's actual address and debugging method.
3. Install and open it:

```sh
adb connect TV_IP:5555
adb -s TV_IP:5555 install -r apps/tv/build/outputs/apk/debug/tv-debug.apk
adb -s TV_IP:5555 shell am start -n com.sogud.bananatv/.MainActivity
```

Try the launcher before changing Home. Configure the dock, wallpaper and idle time in **设置**. If Android provides a default-home picker, select Banana TV there. Some Xiaomi firmware requires a separate, reversible ADB setup: read [native Home and recovery](docs/install.md#native-home-on-the-development-tv) first. Installing the APK alone does not take over the Home key or remove startup ads.

Keep network debugging on a trusted network; never forward ADB to the Internet. Turn it off when maintenance is finished. If you disabled the stock launcher, keep the documented recovery method available.

### Install with an agent

Open the checkout in your coding assistant and use the [agent installation guide](README.agents.md). It covers toolchain setup, separate emulator and TV builds, signing checks, subscriptions, troubleshooting and completion criteria. Start with:

> Read AGENTS.md and README.agents.md. Install Banana TV on TARGET, using its explicitly selected ADB server and serial. Preserve existing data and signing identity. Start in trial mode. Report what you verified and what remains unverified. Do not change Home, system packages or restart the TV without separate authorization.

Replace `TARGET` with the intended emulator or TV. The agent must resolve an unknown target before installing.

## Compatibility and limits

Physical-TV observations below predate the package rename. The new identity needs its own Home, permissions and device acceptance.

| Area | Current status |
| --- | --- |
| Software requirement | Android 9 / API 28 or newer. Xiaomi system integrations are enabled only for supported firmware profiles; a shared brand or Android version does not establish compatibility. |
| Home | Native Home routing and wallpaper-player continuity passed focused 0.1.10 checks with Xiaomi Home disabled and preserved. On this firmware, restoring the stock Home requires ADB. |
| Startup and ads | A supported Xiaomi boot-ad preference is exposed. Cold boot, wake and actual startup-ad removal remain unverified. Ads inside other apps are outside the launcher. |
| Wallpaper | First-draw and player-continuity probes passed before this packaging release. Hardware video layers can be absent from ADB captures; that is not proof of a black picture. |
| TV integration | Native input/settings routes and system screen saver startup were checked on the development firmware. HDMI audio/video with a connected source, casting and Mi Home remote control remain unverified. |
| Performance | The window requests 60 Hz; bundled video is 30 fps. Navigation samples are not a guarantee of steady 60 fps. |
| Media center | The published preview launches apps. Unreleased source adds user-configured sources, native search/playback and resume; emulator movie playback passed. Physical-TV media acceptance is pending. |

v0.1.11 adds the appearance, weather and remote settings described above. Its APK is build-checked; these new features still need physical-TV acceptance. The earlier 0.1.10 checks establish only the Home/integration baseline. Firmware-specific code stays limited to the tested profiles.

## Build

Use JDK 17, Android SDK Platform 35 and Build Tools 34.0.0. Set `JAVA_HOME` and `ANDROID_HOME` to your installations and accept the Android SDK terms before installing SDK packages.

```sh
git clone https://github.com/sogud/banana-tv.git
cd banana-tv
./gradlew --no-daemon :tv:assembleDebug
```

Output: `apps/tv/build/outputs/apk/debug/tv-debug.apk`. Future updates must keep `com.sogud.bananatv` and the same certificate. A signing mismatch requires the matching key; do not uninstall an existing version just to bypass it.

Source and instrumentation directories use `apps/tv/src/{main,androidTest}/java/com/sogud/bananatv/`, matching the Java namespace and component names.

Release builds are unsigned unless all four signing variables are set: `BANANA_TV_KEYSTORE` (an external file), `BANANA_TV_STORE_PASSWORD`, `BANANA_TV_KEY_ALIAS`, `BANANA_TV_KEY_PASSWORD`. Keep the key and passwords outside Git. Run `:tv:assembleRelease :tv:lintRelease` with those variables for a signed build.

For firmware that refuses APKs declaring `CATEGORY_HOME`, `:tv:assembleGuard` builds a package without that declaration (unsigned output: `apps/tv/build/outputs/apk/guard/tv-guard-unsigned.apk`). It uses the same package/data and signing requirements; enable Home compatibility explicitly. Use the standard build when native Home works. [Guard setup and recovery](docs/install.md#guard-build).

Source pointers and device diagnostics: [AGENTS.md](AGENTS.md). Contribution checks: [CONTRIBUTING.md](CONTRIBUTING.md). Release changes: [CHANGELOG.md](CHANGELOG.md).

## Sources and licenses

Integrated source: [GPL-3.0](LICENSE). Original launcher copyrights and MIT terms remain in [LICENSE-MIT](LICENSE-MIT); published v0.1.11 remains MIT. Outfit font: [SIL OFL 1.1](FONT-LICENSE-OFL.txt). *Spring* video and stills: CC BY 4.0, © Blender Foundation; changes and exact sources are in [WALLPAPERS.md](WALLPAPERS.md). The earlier private illustration pack is excluded from this release and its public history. [Full provenance](UPSTREAM.md).

Report bugs through [GitHub Issues](https://github.com/sogud/banana-tv/issues). For sensitive reports, follow [SECURITY.md](SECURITY.md).
