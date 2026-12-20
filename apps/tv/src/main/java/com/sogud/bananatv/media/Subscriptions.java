package com.sogud.bananatv.media;

import android.content.Context;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;

/** Build defaults never replace a subscription the owner has already saved. */
final class Subscriptions {
    final String media, live, guide;

    Subscriptions(Context context) throws Exception {
        JSONObject json;
        try (InputStream input = context.getAssets().open("subscriptions.json"); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096]; int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            json = new JSONObject(output.toString("UTF-8"));
        }
        media = json.getJSONObject("media").getString("subscription");
        JSONObject channels = json.getJSONObject("live");
        org.json.JSONArray urls = channels.getJSONArray("subscriptions");
        StringBuilder addresses = new StringBuilder();
        for (int i = 0; i < urls.length(); i++) {
            if (i > 0) addresses.append('\n');
            addresses.append(urls.getString(i));
        }
        live = addresses.toString();
        guide = channels.getString("epg");
    }
}
