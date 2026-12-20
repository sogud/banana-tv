package com.sogud.bananatv.media;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.AtomicFile;
import android.util.Xml;
import com.sogud.bananatv.R;
import com.sogud.bananatv.source.SourceHttp;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/** User-supplied playlists and XMLTV guides. No channel addresses are bundled. */
final class LiveTv {
    static final class Stream {
        String url;
        final Map<String, String> headers = new LinkedHashMap<>();
    }
    static final class Channel {
        String id, name, group, guideId, guideName;
        final List<Stream> streams = new ArrayList<>();
    }
    static final class Catalog {
        String address = "", guide = "";
        long updated;
        final List<Channel> channels = new ArrayList<>();
        Channel channel(String id) {
            for (Channel channel : channels) if (channel.id.equals(id)) return channel;
            return null;
        }
    }
    static final class Programme {
        String title;
        long start, end;
    }
    private static final Pattern ATTRIBUTE = Pattern.compile("([\\w-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')");
    private static final Pattern CCTV = Pattern.compile("(?i)cctv[-_\\s]*(4k|8k|\\d{1,2})\\s*(plus|\\+)?");
    private static final SourceHttp HTTP = new SourceHttp(new OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS).readTimeout(12, TimeUnit.SECONDS).build());
    private final Context context;
    private final SharedPreferences preferences;
    private final File folder;
    private static volatile Catalog memory;
    private static volatile long memoryStamp;
    private final Map<String, ChannelName> aliases = new LinkedHashMap<>();
    private static final class ChannelName {
        final String id, name;
        ChannelName(String id, String name) { this.id = id; this.name = name; }
    }

    LiveTv(Context context) {
        this.context = context.getApplicationContext();
        preferences = context.getSharedPreferences("live_tv", Context.MODE_PRIVATE);
        folder = new File(context.getFilesDir(), "live-tv");
        for (String entry : context.getResources().getStringArray(R.array.live_channel_aliases)) {
            String[] names = entry.split("\\|"); ChannelName channel = new ChannelName(names[0], names[1]);
            aliases.put(clean(names[0].replaceFirst("\\.cn$", "")), channel);
            for (int i = 1; i < names.length; i++) aliases.put(clean(names[i]), channel);
        }
    }
    Catalog load() throws Exception {
        File file = new File(folder, "playlist.json");
        if (!file.isFile()) return bundled();
        long stamp = file.lastModified();
        if (memory != null && memoryStamp == stamp) return memory;
        JSONObject saved = read("playlist.json");
        Catalog catalog = new Catalog(); catalog.address = saved.getString("address");
        if (saved.has("channels")) {
            JSONArray channels = saved.getJSONArray("channels");
            for (int i = 0; i < channels.length(); i++) {
                JSONObject item = channels.getJSONObject(i); Channel channel = new Channel();
                channel.id = item.getString("id"); channel.name = item.getString("name"); channel.group = item.getString("group");
                channel.guideId = item.optString("guideId"); channel.guideName = item.optString("guideName", channel.name);
                JSONArray streams = item.getJSONArray("streams");
                for (int j = 0; j < streams.length(); j++) {
                    JSONObject value = streams.getJSONObject(j); Stream stream = new Stream(); stream.url = value.getString("url");
                    JSONObject headers = value.optJSONObject("headers");
                    if (headers != null) {
                        java.util.Iterator<String> keys = headers.keys();
                        while (keys.hasNext()) { String key = keys.next(); stream.headers.put(key, headers.getString(key)); }
                    }
                    channel.streams.add(stream);
                }
                catalog.channels.add(channel);
            }
        } else catalog = parse(saved.getString("playlist"), catalog.address);
        catalog.guide = saved.optString("guide", catalog.guide);
        catalog.updated = saved.optLong("updated");
        memory = catalog; memoryStamp = stamp;
        return catalog;
    }
    Catalog bundled() throws Exception {
        Subscriptions subscriptions = new Subscriptions(context);
        Catalog catalog = new Catalog();
        catalog.address = subscriptions.live; catalog.guide = subscriptions.guide;
        return catalog;
    }
    static List<String> addresses(String text) {
        List<String> result = new ArrayList<>();
        if (text.length() > 8192) return result;
        for (String line : text.trim().split("[\\r\\n]+")) {
            if (line.trim().isEmpty()) continue;
            HttpUrl url = HttpUrl.parse(line.trim());
            if (url == null) return Collections.emptyList();
            if (!result.contains(url.toString())) result.add(url.toString());
        }
        return result.size() <= 6 ? result : Collections.emptyList();
    }
    Catalog importPlaylist(String address, String guide, SourceHttp.Scope scope) throws Exception {
        List<String> addresses = addresses(address);
        if (addresses.isEmpty()) throw new IOException(context.getString(R.string.live_invalid_address));
        Catalog catalog = new Catalog(); catalog.address = String.join("\n", addresses);
        Map<String, Channel> merged = new LinkedHashMap<>(); int total = 0;
        for (String url : addresses) {
            byte[] bytes = HTTP.download(new Request.Builder().url(url).build(), 4 * 1024 * 1024, 15000, scope);
            total += bytes.length;
            if (total > 8 * 1024 * 1024) throw new IOException(context.getString(R.string.live_invalid_playlist));
            Catalog feed = parse(new String(bytes, StandardCharsets.UTF_8), url);
            if (catalog.guide.isEmpty()) catalog.guide = feed.guide;
            for (Channel channel : feed.channels) merge(merged, channel);
        }
        catalog.channels.addAll(merged.values());
        if (!guide.trim().isEmpty()) {
            HttpUrl parsed = HttpUrl.parse(guide.trim());
            if (parsed == null) throw new IOException(context.getString(R.string.live_invalid_address));
            catalog.guide = parsed.toString();
        }
        catalog.updated = System.currentTimeMillis();
        JSONArray channels = new JSONArray();
        for (Channel channel : catalog.channels) {
            JSONArray streams = new JSONArray();
            for (Stream stream : channel.streams) streams.put(new JSONObject().put("url", stream.url).put("headers", new JSONObject(stream.headers)));
            channels.put(new JSONObject().put("id", channel.id).put("name", channel.name).put("group", channel.group)
                    .put("guideId", channel.guideId).put("guideName", channel.guideName).put("streams", streams));
        }
        JSONObject saved = new JSONObject().put("channels", channels).put("address", catalog.address)
                .put("guide", catalog.guide).put("updated", catalog.updated);
        scope.runIfOpen(() -> write("playlist.json", saved));
        memory = catalog; memoryStamp = new File(folder, "playlist.json").lastModified();
        return catalog;
    }
    private static void merge(Map<String, Channel> channels, Channel incoming) {
        Channel channel = channels.get(incoming.id);
        if (channel == null) { channels.put(incoming.id, incoming); return; }
        for (Stream stream : incoming.streams) {
            boolean duplicate = false;
            for (Stream existing : channel.streams)
                if (existing.url.equals(stream.url) && existing.headers.equals(stream.headers)) duplicate = true;
            if (!duplicate) channel.streams.add(stream);
        }
    }
    private Catalog parse(String text, String address) throws IOException {
        String normalized = text.replace("\uFEFF", "").trim();
        if (!normalized.startsWith("#EXTM3U") && !normalized.startsWith("<")) normalized = textPlaylist(normalized);
        if (!normalized.startsWith("#EXTM3U") || normalized.contains("#EXT-X-TARGETDURATION")
                || normalized.contains("#EXT-X-STREAM-INF"))
            throw new IOException(context.getString(R.string.live_invalid_playlist));
        Catalog result = new Catalog(); result.address = address;
        HttpUrl base = HttpUrl.parse(address);
        Map<String, Channel> channels = new LinkedHashMap<>();
        Channel pending = null;
        Stream stream = null;
        for (String raw : normalized.split("\\r?\\n")) {
            String line = raw.trim();
            if (line.startsWith("#EXTM3U")) {
                Map<String, String> attributes = attributes(line);
                String guide = attributes.getOrDefault("url-tvg", attributes.getOrDefault("x-tvg-url", ""));
                if (!guide.isEmpty() && base != null) {
                    HttpUrl url = base.resolve(guide.split(",")[0].trim());
                    if (url != null) result.guide = url.toString();
                }
            } else if (line.startsWith("#EXTINF:")) {
                Map<String, String> attributes = attributes(line);
                int comma = -1; char quote = 0;
                for (int i = 0; i < line.length(); i++) {
                    char character = line.charAt(i);
                    if (quote != 0) { if (character == quote) quote = 0; }
                    else if (character == '"' || character == '\'') quote = character;
                    else if (character == ',') { comma = i; break; }
                }
                pending = new Channel(); stream = new Stream();
                pending.name = comma < 0 ? "" : line.substring(comma + 1).trim();
                pending.guideId = attributes.getOrDefault("tvg-id", "");
                pending.guideName = attributes.getOrDefault("tvg-name", pending.name);
                pending.group = attributes.getOrDefault("group-title", "");
                pending.id = pending.guideId.isEmpty() ? pending.name.toLowerCase(Locale.ROOT).replaceAll("\\s+", "") : pending.guideId;
            } else if (pending != null && line.startsWith("#EXTGRP:")) {
                pending.group = line.substring(8).trim();
            } else if (stream != null && line.startsWith("#EXTVLCOPT:")) {
                String option = line.substring(11);
                if (option.startsWith("http-user-agent=")) stream.headers.put("User-Agent", option.substring(16));
                if (option.startsWith("http-referrer=")) stream.headers.put("Referer", option.substring(14));
            } else if (pending != null && !line.isEmpty() && !line.startsWith("#")) {
                String[] parts = line.split("\\|", 2);
                HttpUrl url = base == null ? null : base.resolve(parts[0].trim());
                if (url != null && !webPage(url.host()) && !audioOnly(url) && !pending.name.isEmpty()) {
                    stream.url = url.toString();
                    if (parts.length == 2) {
                        HttpUrl headers = HttpUrl.parse("https://headers.invalid/?" + parts[1]);
                        if (headers != null) for (String key : headers.queryParameterNames()) {
                            if (key.equalsIgnoreCase("User-Agent") || key.equalsIgnoreCase("Referer") || key.equalsIgnoreCase("Origin"))
                                stream.headers.put(key, headers.queryParameter(key));
                        }
                    }
                    String originalGroup = pending.group;
                    normalize(pending); localGroup(pending, originalGroup);
                    pending.streams.add(stream); merge(channels, pending);
                }
                pending = null; stream = null;
            }
        }
        result.channels.addAll(channels.values());
        if (result.channels.isEmpty()) throw new IOException(context.getString(R.string.live_invalid_playlist));
        return result;
    }
    private static String textPlaylist(String text) {
        StringBuilder playlist = new StringBuilder("#EXTM3U\n"); String group = "";
        for (String raw : text.split("\\r?\\n")) {
            String line = raw.trim(); if (line.startsWith("#")) continue;
            int comma = line.indexOf(','); if (comma < 0) comma = line.indexOf('，');
            if (comma < 0) continue;
            String name = line.substring(0, comma).trim(), address = line.substring(comma + 1).trim();
            if (address.equalsIgnoreCase("#genre#")) { group = name.replace('"', '\''); continue; }
            if (HttpUrl.parse(address.split("\\|", 2)[0]) == null) continue;
            playlist.append("#EXTINF:-1 group-title=\"").append(group).append("\",").append(name).append('\n').append(address).append('\n');
        }
        return playlist.toString();
    }
    private static boolean audioOnly(HttpUrl url) {
        String path = url.encodedPath().toLowerCase(Locale.ROOT);
        return url.host().equals("satellitepull.cnr.cn") || path.endsWith(".mp3") || path.endsWith(".aac") || path.endsWith(".m4a");
    }
    private static String clean(String text) {
        return text.replace('（', '(').replace('）', ')').replace('【', '[').replace('】', ']').toLowerCase(Locale.ROOT).replaceAll("\\([^)]*\\)|\\[[^]]*\\]", "")
                .replaceAll("(?:超高清|高清|标清|蓝光|hd|fhd|uhd)$", "").replaceAll("[\\s._-]+", "");
    }
    private void normalize(Channel channel) {
        String hint = channel.guideId + " " + channel.guideName + " " + channel.name;
        Matcher cctv = CCTV.matcher(hint);
        if (cctv.find()) {
            String number = cctv.group(1).toUpperCase(Locale.ROOT), suffix = "";
            if (cctv.group(2) != null) suffix = "Plus";
            if (number.equals("4")) {
                if (hint.matches("(?is).*(europe|欧洲).*")) suffix = "Europe";
                else if (hint.matches("(?is).*(america|美洲).*")) suffix = "America";
                else suffix = "Asia";
            }
            channel.id = "CCTV" + number + suffix + ".cn";
            channel.name = "CCTV-" + number + (suffix.equals("Plus") ? "+" : "");
            if (number.equals("4")) channel.name = context.getString(suffix.equals("Europe") ? R.string.live_cctv4_europe : suffix.equals("America") ? R.string.live_cctv4_america : R.string.live_cctv4_asia);
            channel.group = context.getString(R.string.live_cctv); return;
        }
        if (channel.guideId.startsWith("CGTN")) { channel.id = channel.guideId.replaceFirst("@.*$", ""); channel.group = context.getString(R.string.live_cctv); return; }
        String id = clean(channel.guideId.replaceFirst("@.*$", "").replaceFirst("\\.cn$", ""));
        String name = clean(channel.name), guideName = clean(channel.guideName);
        ChannelName known = aliases.get(id);
        if (known == null) known = aliases.get(name);
        if (known == null) known = aliases.get(guideName);
        if (known != null) {
            channel.id = known.id; channel.name = known.name;
            channel.group = context.getString(channel.name.endsWith("卫视") ? R.string.live_satellite : R.string.live_local); return;
        }
        if (channel.name.contains("卫视") || channel.name.contains("衛視")) {
            channel.name = channel.name.replace("衛視", "卫视").replaceAll("\\([^)]*\\)|\\[[^]]*\\]", "").trim();
            channel.id = clean(channel.name); channel.group = context.getString(R.string.live_satellite);
        } else if (channel.guideId.matches(".*\\.cn(?:@.*)?") || channel.group.equalsIgnoreCase("China") || channel.group.contains("地方")
                || channel.group.matches(".*(广东|浙江|北京|上海|重庆|江苏|辽宁|湖南|湖北|广西|天津|四川|陕西|福建|海南|河南|河北|贵州|甘肃|新疆|山东|山西|安徽|吉林|内蒙古|云南|青海|黑龙江).*")) {
            channel.group = context.getString(R.string.live_local);
            if (channel.name.matches(".*[\\u4e00-\\u9fff].*")) channel.id = clean(channel.name);
            else if (!channel.guideId.isEmpty()) channel.id = channel.guideId.replaceFirst("@.*$", "");
        }
    }
    private void localGroup(Channel channel, String originalGroup) {
        String local = context.getString(R.string.live_local);
        if (!channel.group.equals(local)) return;
        for (String entry : context.getResources().getStringArray(R.array.live_local_regions)) {
            String[] names = entry.split("\\|"); boolean matches = originalGroup.contains(names[0]);
            for (String name : names) if (channel.name.startsWith(name)) matches = true;
            if (matches) { channel.group = local + " · " + names[0]; return; }
        }
    }
    private static Map<String, String> attributes(String value) {
        Map<String, String> result = new LinkedHashMap<>();
        Matcher matcher = ATTRIBUTE.matcher(value);
        while (matcher.find()) result.put(matcher.group(1).toLowerCase(Locale.ROOT), matcher.group(2) == null ? matcher.group(3) : matcher.group(2));
        return result;
    }
    private static boolean webPage(String host) {
        return host.equals("youtu.be") || host.equals("youtube.com") || host.endsWith(".youtube.com")
                || host.equals("twitch.tv") || host.endsWith(".twitch.tv");
    }
    Map<String, List<Programme>> guide(Catalog catalog, boolean refresh, SourceHttp.Scope scope) throws Exception {
        if (catalog.guide.isEmpty()) return Collections.emptyMap();
        JSONObject saved = null;
        try { saved = read("guide.json"); } catch (Exception ignored) { }
        if (!refresh && saved != null && catalog.guide.equals(saved.optString("address"))) return decodeGuide(saved);
        byte[] bytes = HTTP.download(new Request.Builder().url(catalog.guide).build(), 12 * 1024 * 1024, 20000, scope);
        InputStream input = new ByteArrayInputStream(bytes);
        if (bytes.length > 2 && (bytes[0] & 255) == 31 && (bytes[1] & 255) == 139) input = new GZIPInputStream(input);
        Map<String, List<Programme>> programmes = new LinkedHashMap<>();
        Map<String, String> names = new LinkedHashMap<>();
        for (Channel channel : catalog.channels) {
            if (!channel.guideId.isEmpty()) names.put(channel.guideId, channel.id);
            names.put(channel.guideName, channel.id); names.put(channel.name, channel.id);
        }
        long now = System.currentTimeMillis();
        // Bound decompression as well as the network response.
        try (InputStreamReader reader = new InputStreamReader(input, StandardCharsets.UTF_8)) {
            java.io.CharArrayWriter xml = new java.io.CharArrayWriter();
            char[] buffer = new char[8192]; int count;
            while ((count = reader.read(buffer)) != -1) {
                scope.check();
                if (xml.size() + count > 16 * 1024 * 1024) throw new IOException(context.getString(R.string.live_guide_failed));
                xml.write(buffer, 0, count);
            }
            XmlPullParser parser = Xml.newPullParser(); parser.setInput(new java.io.CharArrayReader(xml.toCharArray()));
            if (parser.nextTag() != XmlPullParser.START_TAG || !parser.getName().equals("tv"))
                throw new IOException(context.getString(R.string.live_guide_failed));
            String owner = ""; Programme programme = null;
            for (int event = parser.getEventType(); event != XmlPullParser.END_DOCUMENT; event = parser.next()) {
                scope.check();
                if (event == XmlPullParser.START_TAG && parser.getName().equals("channel")) owner = parser.getAttributeValue(null, "id");
                else if (event == XmlPullParser.START_TAG && parser.getName().equals("display-name")) {
                    String name = parser.nextText();
                    if (names.containsKey(name) && owner != null) names.put(owner, names.get(name));
                } else if (event == XmlPullParser.START_TAG && parser.getName().equals("programme")) {
                    owner = names.get(parser.getAttributeValue(null, "channel")); programme = null;
                    long start = date(parser.getAttributeValue(null, "start")), end = date(parser.getAttributeValue(null, "stop"));
                    if (owner != null && end > now && start < now + 86400000L && end > start) {
                        programme = new Programme(); programme.start = start; programme.end = end;
                    }
                } else if (event == XmlPullParser.START_TAG && parser.getName().equals("title") && programme != null) {
                    programme.title = parser.nextText();
                } else if (event == XmlPullParser.END_TAG && parser.getName().equals("programme") && programme != null) {
                    if (programme.title != null) programmes.computeIfAbsent(owner, key -> new ArrayList<>()).add(programme);
                    programme = null;
                }
            }
        }
        JSONObject encoded = new JSONObject().put("address", catalog.guide).put("updated", now);
        JSONObject channels = new JSONObject();
        for (Map.Entry<String, List<Programme>> entry : programmes.entrySet()) {
            entry.getValue().sort(Comparator.comparingLong(programme -> programme.start));
            JSONArray list = new JSONArray();
            for (Programme programme : entry.getValue()) list.put(new JSONObject().put("title", programme.title).put("start", programme.start).put("end", programme.end));
            channels.put(entry.getKey(), list);
        }
        encoded.put("channels", channels); scope.runIfOpen(() -> write("guide.json", encoded));
        return programmes;
    }
    boolean guideNeedsRefresh(Catalog catalog) {
        try {
            JSONObject saved = read("guide.json");
            return !catalog.guide.equals(saved.optString("address")) || System.currentTimeMillis() - saved.optLong("updated") > 3600000;
        } catch (Exception error) { return true; }
    }
    private static long date(String text) {
        if (text == null) return 0;
        try {
            String value = text.trim();
            SimpleDateFormat format = new SimpleDateFormat(value.length() > 14 ? "yyyyMMddHHmmss Z" : "yyyyMMddHHmmss", Locale.ROOT);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            return format.parse(value).getTime();
        } catch (java.text.ParseException error) { return 0; }
    }
    private Map<String, List<Programme>> decodeGuide(JSONObject saved) throws Exception {
        Map<String, List<Programme>> result = new LinkedHashMap<>();
        JSONObject channels = saved.getJSONObject("channels");
        java.util.Iterator<String> keys = channels.keys();
        while (keys.hasNext()) {
            String key = keys.next(); JSONArray list = channels.getJSONArray(key); List<Programme> values = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                JSONObject item = list.getJSONObject(i); Programme programme = new Programme();
                programme.title = item.getString("title"); programme.start = item.getLong("start"); programme.end = item.getLong("end"); values.add(programme);
            }
            result.put(key, values);
        }
        return result;
    }
    String programme(Channel channel, Map<String, List<Programme>> guide) {
        long now = System.currentTimeMillis();
        List<Programme> programmes = guide.get(channel.id);
        if (programmes != null) for (Programme programme : programmes) {
            if (programme.end <= now) continue;
            if (programme.start <= now) return programme.title;
            return context.getString(R.string.live_next_programme, new SimpleDateFormat("HH:mm", Locale.ROOT).format(programme.start), programme.title);
        }
        return context.getString(R.string.live_no_programme);
    }
    boolean favorite(Channel channel) { return preferences.getBoolean("favorite:" + channel.id, false); }
    void toggleFavorite(Channel channel) { preferences.edit().putBoolean("favorite:" + channel.id, !favorite(channel)).apply(); }
    String last() { return preferences.getString("last", ""); }
    void watched(Channel channel) { preferences.edit().putString("last", channel.id).apply(); }
    String group() { return preferences.getString("group", "all"); }
    void group(String group) { preferences.edit().putString("group", group).apply(); }
    boolean hideFailed() { return preferences.getBoolean("hide_failed", true); }
    void hideFailed(boolean value) { preferences.edit().putBoolean("hide_failed", value).apply(); }
    boolean domesticOnly() { return preferences.getBoolean("domestic_only", false); }
    void domesticOnly(boolean value) { preferences.edit().putBoolean("domestic_only", value).apply(); }
    boolean inScope(Channel channel) {
        return !domesticOnly() || channel.group.equals(context.getString(R.string.live_cctv))
                || channel.group.equals(context.getString(R.string.live_satellite)) || channel.group.startsWith(context.getString(R.string.live_local));
    }
    List<String> groups(Catalog catalog) {
        java.util.Set<String> names = new java.util.LinkedHashSet<>();
        for (Channel channel : catalog.channels) if (inScope(channel) && !channel.group.isEmpty()) names.add(channel.group);
        java.util.Set<String> ordered = new java.util.LinkedHashSet<>();
        String cctv = context.getString(R.string.live_cctv), satellite = context.getString(R.string.live_satellite), local = context.getString(R.string.live_local);
        if (names.contains(cctv)) ordered.add(cctv);
        if (names.contains(satellite)) ordered.add(satellite);
        for (String name : names) if (name.startsWith(local)) { ordered.add(local); break; }
        for (String entry : context.getResources().getStringArray(R.array.live_local_regions)) {
            String name = local + " · " + entry.split("\\|")[0];
            if (names.contains(name)) ordered.add(name);
        }
        ordered.addAll(names); return new ArrayList<>(ordered);
    }
    List<Channel> channels(Catalog catalog, boolean filterFailed) {
        List<Channel> result = new ArrayList<>(); String group = group();
        for (Channel channel : catalog.channels) {
            if (!inScope(channel)) continue;
            if (group.equals("favorites") && !favorite(channel)) continue;
            if (group.equals("recent") && !channel.id.equals(last())) continue;
            if (group.startsWith("group:")) {
                String wanted = group.substring(6);
                if (wanted.equals(context.getString(R.string.live_local))) { if (!channel.group.startsWith(wanted)) continue; }
                else if (!channel.group.equals(wanted)) continue;
            }
            // Unknown channels can be selected and checked on demand; hide only known failures.
            if (filterFailed && !available(channel) && !needsCheck(channel)) continue;
            result.add(channel);
        }
        return result;
    }
    private JSONObject health(Stream stream) {
        try {
            JSONObject value = new JSONObject(preferences.getString("check:" + stream.url, "{}"));
            if (!value.optBoolean("ok") && value.optInt("version") < 2) return new JSONObject();
            long age = System.currentTimeMillis() - value.optLong("checked");
            long lifetime = value.optBoolean("ok") ? TimeUnit.HOURS.toMillis(6) : TimeUnit.MINUTES.toMillis(10);
            return age >= 0 && age < lifetime ? value : new JSONObject();
        } catch (org.json.JSONException error) { return new JSONObject(); }
    }
    boolean available(Channel channel) {
        for (Stream stream : channel.streams) if (usable(stream)) return true;
        return false;
    }
    boolean usable(Stream stream) { return !disabled(stream) && health(stream).optBoolean("ok", false); }
    int playable(Channel channel, int requested, java.util.Set<Integer> excluded, SourceHttp.Scope scope) throws Exception {
        if (requested >= 0 && requested < channel.streams.size() && !excluded.contains(requested)
                && usable(channel.streams.get(requested))) return requested;
        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < channel.streams.size(); i++) if (!excluded.contains(i) && !disabled(channel.streams.get(i))) order.add(i);
        order.sort(Comparator.comparingLong(index -> {
            JSONObject value = health(channel.streams.get(index));
            return value.optBoolean("ok") ? value.optLong("latency") : 100000L;
        }));
        SourceHttp.Scope probes = new SourceHttp.Scope() {
            @Override public synchronized void check() throws java.io.InterruptedIOException { super.check(); scope.check(); }
            @Override public synchronized void attach(okhttp3.Call call) throws java.io.InterruptedIOException { super.attach(call); scope.attach(call); }
            @Override public synchronized void detach(okhttp3.Call call) { super.detach(call); scope.detach(call); }
        };
        java.util.concurrent.ExecutorService workers = java.util.concurrent.Executors.newFixedThreadPool(3);
        java.util.concurrent.CompletionService<Integer> completed = new java.util.concurrent.ExecutorCompletionService<>(workers);
        int pending = 0;
        long deadline = android.os.SystemClock.elapsedRealtime() + 8000;
        try {
            for (int index : order) {
                Stream stream = channel.streams.get(index);
                if (usable(stream)) return index;
                if (health(stream).has("ok")) continue;
                pending++;
                completed.submit(() -> checkStream(stream, Math.min(4500, Math.max(1, deadline - android.os.SystemClock.elapsedRealtime())), probes) ? index : -1);
            }
            while (pending-- > 0) {
                scope.check(); long remaining = deadline - android.os.SystemClock.elapsedRealtime();
                if (remaining <= 0) break;
                java.util.concurrent.Future<Integer> result = completed.poll(remaining, TimeUnit.MILLISECONDS);
                if (result == null) break;
                try { int index = result.get(); if (index >= 0) return index; }
                catch (java.util.concurrent.ExecutionException error) { scope.check(); }
            }
        } finally { probes.cancel(); workers.shutdownNow(); }
        throw new IOException(context.getString(R.string.live_channel_unavailable));
    }
    void retry(Stream stream) { preferences.edit().remove("check:" + stream.url).apply(); }
    boolean needsCheck(Channel channel) {
        for (Stream stream : channel.streams) if (!disabled(stream) && !health(stream).has("ok")) return true;
        return false;
    }
    boolean disabled(Stream stream) { return preferences.getBoolean("disabled:" + stream.url, false); }
    void disabled(Stream stream, boolean value) { preferences.edit().putBoolean("disabled:" + stream.url, value).apply(); }
    String healthLabel(Channel channel) {
        return healthLabel(channel.streams.get(preferred(channel)));
    }
    String healthLabel(Stream stream) {
        if (disabled(stream)) return context.getString(R.string.live_line_disabled);
        JSONObject health = health(stream);
        if (!health.has("ok")) return context.getString(R.string.live_unchecked);
        if (!health.optBoolean("ok")) return health.optString("reason");
        if (health.optBoolean("played")) return context.getString(R.string.live_played);
        return context.getString(R.string.live_reachable, health.optLong("latency") / 1000f);
    }
    int checkedLines(Channel channel) {
        int count = 0;
        for (Stream stream : channel.streams) if (!disabled(stream) && health(stream).optBoolean("ok", false)) count++;
        return count;
    }
    int preferred(Channel channel) {
        int selected = 0; long best = Long.MAX_VALUE;
        for (int i = 0; i < channel.streams.size(); i++) {
            if (disabled(channel.streams.get(i))) continue;
            JSONObject health = health(channel.streams.get(i));
            long score = health.optBoolean("ok", true) ? health.optLong("latency", 100000) + health.optLong("buffer") : 1000000;
            if (score < best) { best = score; selected = i; }
        }
        return selected;
    }
    void observation(Stream stream, long millis) { record(stream, true, millis, "", true, null); }
    void failed(Stream stream, String reason) { record(stream, false, 0, reason, false, null); }
    void buffering(Stream stream, long millis) {
        try {
            JSONObject value = health(stream).put("buffer", 5000 + millis);
            preferences.edit().putString("check:" + stream.url, value.toString()).apply();
        } catch (org.json.JSONException error) { throw new IllegalStateException(error); }
    }
    private void record(Stream stream, boolean ok, long latency, String reason, boolean played, String format) {
        try {
            if (format == null) format = health(stream).optString("format");
            JSONObject value = new JSONObject().put("version", 2).put("ok", ok).put("checked", System.currentTimeMillis())
                    .put("latency", latency).put("reason", reason).put("played", played).put("format", format);
            preferences.edit().putString("check:" + stream.url, value.toString()).apply();
        } catch (org.json.JSONException error) { throw new IllegalStateException(error); }
    }
    JSONObject resolve(Stream stream, SourceHttp.Scope scope) throws Exception {
        if (disabled(stream)) throw new IOException(context.getString(R.string.live_line_disabled));
        JSONObject source = new JSONObject().put("url", stream.url).put("header", new JSONObject(stream.headers));
        String path = HttpUrl.get(stream.url).encodedPath().toLowerCase(Locale.ROOT);
        String format = health(stream).optString("format");
        if (path.endsWith(".m3u8")) format = "hls";
        else if (path.endsWith(".mpd")) format = "dash";
        if (!format.isEmpty()) source.put("format", format);
        else if (!path.matches(".*\\.(ts|flv|mp4|m4v|mkv|webm)$")) {
            long latency = MediaSourceQuality.sample(source, 4500, scope, true);
            scope.check(); record(stream, true, latency, "", false, source.optString("format"));
        }
        return source;
    }
    boolean check(Channel channel, SourceHttp.Scope scope) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 6000;
        List<Stream> candidates = new ArrayList<>(channel.streams);
        // A second group check can validate backups instead of repeatedly checking the same primary.
        candidates.sort(Comparator.comparingInt(stream -> {
            JSONObject value = health(stream);
            if (!value.has("ok")) return 0;
            return value.optBoolean("ok") ? 1 : 2;
        }));
        for (Stream stream : candidates) {
            if (disabled(stream) || (health(stream).has("ok") && !usable(stream))) continue;
            scope.check(); long remaining = deadline - android.os.SystemClock.elapsedRealtime();
            if (remaining <= 0) return checkedLines(channel) > 0;
            if (checkStream(stream, remaining, scope)) return true;
        }
        return checkedLines(channel) > 0;
    }
    private boolean checkStream(Stream stream, long budget, SourceHttp.Scope scope) throws Exception {
        try {
            JSONObject source = new JSONObject().put("url", stream.url).put("header", new JSONObject(stream.headers));
            long latency = MediaSourceQuality.sample(source, budget, scope, true);
            scope.check(); record(stream, true, latency, "", false, source.optString("format")); return true;
        } catch (Exception error) {
            scope.check(); failed(stream, failure(error)); return false;
        }
    }
    void checkBackups(Channel channel, int playing, SourceHttp.Scope scope, java.util.function.IntConsumer progress) throws Exception {
        for (int i = 0; i < channel.streams.size(); i++) {
            scope.check();
            if (i != playing && !disabled(channel.streams.get(i))) checkStream(channel.streams.get(i), 4500, scope);
            progress.accept(i + 1);
        }
    }
    String failure(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof javax.net.ssl.SSLException) return context.getString(R.string.live_certificate_error);
            if (cause instanceof MediaSourceQuality.HttpFailure) return context.getString(R.string.live_http_error, ((MediaSourceQuality.HttpFailure) cause).status);
            if (cause instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)
                return context.getString(R.string.live_http_error, ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) cause).responseCode);
            if (cause instanceof java.net.UnknownHostException) return context.getString(R.string.live_dns_error);
            if (cause instanceof java.net.SocketTimeoutException) return context.getString(R.string.live_timeout);
            if (cause instanceof java.io.InterruptedIOException) return context.getString(R.string.live_timeout);
            if (cause instanceof java.net.ConnectException) return context.getString(R.string.live_connection_refused);
            if ("HTML is not media".equals(cause.getMessage()) || "JSON is not media".equals(cause.getMessage())) return context.getString(R.string.live_web_page);
        }
        return context.getString(R.string.live_unplayable);
    }
    private JSONObject read(String name) throws Exception {
        try (InputStream input = new AtomicFile(new File(folder, name)).openRead()) {
            java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[8192]; int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return new JSONObject(output.toString("UTF-8"));
        }
    }
    private void write(String name, JSONObject value) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Cannot save live TV configuration");
        AtomicFile file = new AtomicFile(new File(folder, name)); FileOutputStream output = null;
        try {
            output = file.startWrite(); output.write(value.toString().getBytes(StandardCharsets.UTF_8)); file.finishWrite(output);
        } catch (IOException error) { file.failWrite(output); throw error; }
    }
}
