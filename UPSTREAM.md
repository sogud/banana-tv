# Sources and licenses

## Code origin

Banana TV is derived from [Gathin23/cleanyourtv](https://github.com/Gathin23/cleanyourtv), previously named `tv-vibehack`, at commit [`19f3c224fe68843cb2ff0df3157b81622bbe1266`](https://github.com/Gathin23/cleanyourtv/tree/19f3c224fe68843cb2ff0df3157b81622bbe1266). Its MIT terms and Gathin copyright are retained in [LICENSE-MIT](LICENSE-MIT) and the APK's [notices](apps/tv/src/main/assets/OPEN_SOURCE_LICENSES.txt).

Banana TV adds Chinese settings, an editable persistent dock, static/video wallpaper handling, wallpaper color extraction, Home continuity/recovery, an Android DreamService and adapters for a verified Xiaomi firmware. It does not incorporate every feature or device list now present upstream.

## Design references

- [Couchy](https://github.com/conreo/couchy-launcher) and [Arc](https://github.com/meddouribadis/arclauncher): interaction and layout references. No code or assets from these GPL projects are included.
- Apple TV: layout and focus principles. No Apple graphics or software are included; Banana TV is an independent project.

## Assets

- Outfit: © 2021 The Outfit Project Authors, [SIL OFL 1.1](FONT-LICENSE-OFL.txt).
- *Spring* (2019): © Blender Foundation | cloud.blender.org/spring, CC BY 4.0. Video excerpt, poster and still-frame modifications are documented in [WALLPAPERS.md](WALLPAPERS.md).
- Banana icon and banner: original project artwork. The icon was created with image generation for Banana TV; no Apple image is bundled.
- Installed app icons: read from apps on the TV at runtime, not bundled in this repository.

The public package excludes the earlier private illustration collection and any personal video installed separately on a TV. Third-party media rights are separate from the project's GPL-3.0 code license.

## Aerial

[Aerial](https://github.com/pengchujin/aerial-tv), commit `9e353aa9aec9277521bade4894c7efe2d261e953`, copyright 2026 pengchujin (MIT). Banana TV reimplements its launcher features in Java and Android Views and adapts its gradient palettes, aerial catalogue and bounded streaming-cache design. The films are streamed from Apple; they are not included in the APK and are not covered by the code license.

## FongMi media core

[FongMi/TV](https://github.com/FongMi/TV), commit `7efe49031334048b043e698b4d9e195764fb1f20`, GPL-3.0. The unreleased native media center vendors its CatVod core in `media-core/`; original hashes, exclusions and modifications are documented there. The original launcher MIT notices remain in `LICENSE-MIT`. The combined source uses GPL-3.0; the published v0.1.11 launcher retains its original license. Optional upstream runtime APKs are not bundled.

## Navigation sound

The optional `ui_focus.wav` is an original synthesized 45 ms tone (760 Hz and 1140 Hz, mono PCM at 24 kHz). It uses no external samples and is distributed under the project’s [GPL-3.0 license](LICENSE).
