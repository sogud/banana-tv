package com.sogud.bananatv;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/** TV and phone editing share the same saved names, folders and tile order. */
final class HomeLayout {
    private final Context context;
    private JSONObject names, groups;
    HomeLayout(Context context) { this.context = context; names = object("tile_names"); groups = object("tile_folders"); }
    private JSONObject object(String key) {
        try { return new JSONObject(HomeOptions.text(context, key, "{}")); }
        catch (org.json.JSONException ignored) { return new JSONObject(); }
    }
    String label(String key, String fallback) {
        String value = names.optString(key).trim();
        return value.isEmpty() ? fallback : value;
    }
    void rename(String key, String name) throws Exception {
        if (name.length() > 40) throw new IllegalArgumentException();
        JSONObject names = object("tile_names");
        if (name.trim().isEmpty()) names.remove(key); else names.put(key, name.trim());
        HomeOptions.set(context, "tile_names", names.toString());
        this.names = names;
    }
    List<String> folders() {
        List<String> result = new ArrayList<>();
        java.util.Iterator<String> keys = groups.keys();
        while (keys.hasNext()) result.add(keys.next());
        return result;
    }
    List<String> members(String folder) {
        JSONArray values = groups.optJSONArray(folder);
        List<String> result = new ArrayList<>();
        if (values != null) for (int i = 0; i < values.length(); i++) result.add(values.optString(i));
        return result;
    }
    String folderOf(String app) {
        for (String folder : folders()) if (members(folder).contains(app)) return folder;
        return "";
    }
    String createFolder(String name) throws Exception {
        if (folders().size() >= 30 || name.trim().isEmpty() || name.length() > 40) throw new IllegalArgumentException();
        String id = "folder:" + java.util.UUID.randomUUID();
        JSONObject folders = object("tile_folders"); folders.put(id, new JSONArray());
        HomeOptions.set(context, "tile_folders", folders.toString()); groups = folders; rename(id, name);
        return id;
    }
    void assign(String app, String target) throws Exception {
        JSONObject folders = object("tile_folders");
        if (!target.isEmpty() && !folders.has(target) || app.startsWith("folder:") || app.startsWith("input:"))
            throw new IllegalArgumentException();
        for (String folder : folders()) {
            List<String> apps = members(folder); apps.remove(app);
            if (folder.equals(target)) apps.add(app);
            folders.put(folder, new JSONArray(apps));
        }
        HomeOptions.set(context, "tile_folders", folders.toString());
        groups = folders;
    }
    void deleteFolder(String key) throws Exception {
        JSONObject folders = object("tile_folders"); folders.remove(key);
        HomeOptions.set(context, "tile_folders", folders.toString()); groups = folders; rename(key, "");
    }
    void move(String key, String target) throws Exception {
        String folder = folderOf(key);
        if (!folder.equals(folderOf(target))) throw new IllegalArgumentException();
        if (folder.isEmpty()) {
            JSONArray saved = new JSONArray(HomeOptions.text(context, "tile_order", "[]"));
            List<String> order = new ArrayList<>();
            for (int i = 0; i < saved.length(); i++) order.add(saved.getString(i));
            HomeOptions.set(context, "tile_order", new JSONArray(TileOrder.move(order, key, target)).toString());
        } else {
            JSONObject folders = object("tile_folders");
            folders.put(folder, new JSONArray(TileOrder.move(members(folder), key, target)));
            HomeOptions.set(context, "tile_folders", folders.toString());
            groups = folders;
        }
    }
}
