package com.sogud.bananatv.media;

import android.content.Context;
import com.github.catvod.crawler.Spider;
import com.sogud.bananatv.source.script.ScriptSession;
import com.sogud.bananatv.source.script.ScriptWorkerClient;
import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Adapts the existing catalog callbacks to an independently hosted ES-module session. */
final class MediaScriptSource extends Spider {
    private static final long TIMEOUT = 15000;
    private final String address, key;
    private final MediaSourceRuntime.Reader reader;
    private final boolean python;
    private ScriptWorkerClient worker;

    MediaScriptSource(String address, String key, MediaSourceRuntime.Reader reader) {
        this(address, key, reader, false);
    }
    MediaScriptSource(String address, String key, MediaSourceRuntime.Reader reader, boolean python) {
        this.address = address; this.key = key; this.reader = reader; this.python = python;
    }
    @Override public void init(Context context, String extension) throws Exception {
        String code = reader.read(address);
        Map<String, String> modules = new HashMap<>();
        String entry = python ? "source.py" : address;
        modules.put(entry, code);
        // This explicit profile supplies the independently bundled parser/crypto libraries.
        boolean drpy = !python && code.contains("./drpy-core-lite.min.js");
        Object initialization = extension;
        if (drpy && (extension.startsWith("https://") || extension.startsWith("http://"))) {
            initialization = reader.read(extension);
        } else if (!python && (extension.trim().startsWith("{") || extension.trim().startsWith("["))) {
            initialization = new JSONTokener(extension).nextValue();
        }
        ScriptWorkerClient.Profile profile = python ? ScriptWorkerClient.Profile.PYTHON : drpy ? ScriptWorkerClient.Profile.DRPY : ScriptWorkerClient.Profile.LIBRARIES;
        ScriptWorkerClient.Source source = new ScriptWorkerClient.Source(entry, modules, key, profile,
                python ? new JSONArray().put(initialization).put(MediaSourceRuntime.proxyUrl() + "?siteKey=" + android.net.Uri.encode(key))
                        : new JSONArray().put(initialization));
        worker = ScriptWorkerClient.open(context, source, TIMEOUT);
    }
    private String call(ScriptSession.Operation operation, JSONArray arguments) throws IOException {
        if (worker == null) throw new IOException("Source is not initialized");
        String value = worker.call(operation, arguments, TIMEOUT);
        return value == null ? "" : value;
    }
    @Override public String homeContent(boolean filter) throws Exception {
        return call(ScriptSession.Operation.HOME, new JSONArray().put(filter));
    }
    @Override public String homeVideoContent() throws Exception {
        return call(ScriptSession.Operation.HOME_VIDEO, new JSONArray());
    }
    @Override public String categoryContent(String id, String page, boolean filter, HashMap<String, String> options) throws Exception {
        return call(ScriptSession.Operation.CATEGORY, new JSONArray().put(id).put(page).put(filter).put(new JSONObject(options)));
    }
    @Override public String searchContent(String word, boolean quick) throws Exception { return searchContent(word, quick, "1"); }
    @Override public String searchContent(String word, boolean quick, String page) throws Exception {
        return call(ScriptSession.Operation.SEARCH, new JSONArray().put(word).put(quick).put(page));
    }
    @Override public String detailContent(List<String> ids) throws Exception {
        return call(ScriptSession.Operation.DETAIL, new JSONArray().put(python ? new JSONArray(ids) : ids.get(0)));
    }
    @Override public String playerContent(String flag, String id, List<String> flags) throws Exception {
        return call(ScriptSession.Operation.PLAY, new JSONArray().put(flag).put(id).put(new JSONArray(flags)));
    }
    @Override public Object[] proxy(Map<String, String> params) throws Exception {
        String value = call(ScriptSession.Operation.PROXY, new JSONArray().put(new JSONObject(params)));
        if (value.isEmpty()) return null;
        JSONArray parts = new JSONArray(value);
        if (parts.length() < 3) throw new IOException("Invalid source proxy response");
        Object[] response = new Object[parts.length()];
        for (int index = 0; index < parts.length(); index++) response[index] = parts.get(index);
        JSONObject binary = parts.optJSONObject(2);
        if (binary != null && binary.has("__banana_bytes"))
            response[2] = android.util.Base64.decode(binary.getString("__banana_bytes"), android.util.Base64.DEFAULT);
        if (parts.optJSONObject(3) != null) {
            Map<String, String> headers = new HashMap<>();
            java.util.Iterator<String> names = parts.getJSONObject(3).keys();
            while (names.hasNext()) { String name = names.next(); headers.put(name, parts.getJSONObject(3).getString(name)); }
            response[3] = headers;
        }
        return response;
    }
    @Override public void destroy() {
        if (worker != null) { worker.close(); worker = null; }
    }
}
