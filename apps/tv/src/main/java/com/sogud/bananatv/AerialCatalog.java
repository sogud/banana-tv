package com.sogud.bananatv;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Catalogue and caption data from Aerial, copyright 2026 pengchujin (MIT). */
final class AerialCatalog {
    static final class Film {
        final String id;
        final String label;
        String url;
        final String fallback;
        final JSONArray captions;
        Film(Context context, JSONObject item, boolean uhd, boolean dolbyVision) throws Exception {
            id = item.getString("id"); label = item.getString("label");
            fallback = item.getString("url"); url = fallback; captions = item.getJSONArray("captions");
            String quality = HomeOptions.text(context, "aerial_quality", "auto");
            if (!quality.equals("1080") && uhd && !item.optString("uhd").isEmpty()) url = item.getString("uhd");
            if ((quality.equals("dv") || quality.equals("auto")) && dolbyVision && !item.optString("dv").isEmpty()) url = item.getString("dv");
            if (!url.startsWith("https://sylvan.apple.com/")) throw new IllegalArgumentException("Untrusted film host");
        }
        String cacheKey() { return id + ":" + Integer.toHexString(url.hashCode()); }
        String caption(long millis) {
            String text = label;
            for (int i = 0; i < captions.length(); i++) {
                JSONArray entry = captions.optJSONArray(i);
                if (entry == null || entry.optInt(0) > millis / 1000) break;
                text = entry.optString(1, label);
            }
            return text.replace('\u00a0', ' ');
        }
    }
    static List<Film> load(Context context) {
        List<Film> films = new ArrayList<>();
        boolean uhd = decodes("video/hevc"), dolbyVision = decodes("video/dolby-vision");
        android.view.WindowManager windows = context.getSystemService(android.view.WindowManager.class);
        boolean hdrDisplay = false;
        if (windows != null) for (int type : windows.getDefaultDisplay().getHdrCapabilities().getSupportedHdrTypes())
            if (type == android.view.Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION) hdrDisplay = true;
        dolbyVision = dolbyVision && hdrDisplay;
        try (InputStream in = context.getAssets().open("aerials.json"); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int count;
            while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
            JSONArray videos = new JSONObject(out.toString(StandardCharsets.UTF_8.name())).getJSONArray("videos");
            for (int i = 0; i < videos.length(); i++) films.add(new Film(context, videos.getJSONObject(i), uhd, dolbyVision));
        } catch (Exception ignored) { films.clear(); }
        return films;
    }
    private static boolean decodes(String type) {
        for (android.media.MediaCodecInfo codec : new android.media.MediaCodecList(android.media.MediaCodecList.ALL_CODECS).getCodecInfos()) {
            if (codec.isEncoder()) continue;
            for (String supported : codec.getSupportedTypes()) if (supported.equalsIgnoreCase(type)) {
                try {
                    android.media.MediaCodecInfo.VideoCapabilities video = codec.getCapabilitiesForType(supported).getVideoCapabilities();
                    if (video != null && video.areSizeAndRateSupported(3840, 2160, 30)) return true;
                } catch (IllegalArgumentException ignored) { }
            }
        }
        return false;
    }
}
