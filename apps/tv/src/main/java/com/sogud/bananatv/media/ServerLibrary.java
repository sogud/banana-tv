package com.sogud.bananatv.media;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import com.sogud.bananatv.R;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONArray;
import org.json.JSONObject;
import static com.sogud.bananatv.media.MediaModels.*;
import static com.sogud.bananatv.media.ServerClient.body;

/** Translate the server contract once, at the existing native catalog boundary. */
final class ServerLibrary {
    final Site online, cached, restricted;
    private final MediaEngine engine;
    private final Context context;
    private final SharedPreferences prefs;
    private final FilmIndex index;
    private final ScheduledExecutorService sync = Executors.newSingleThreadScheduledExecutor();
    private final Map<String,String> ids = Collections.synchronizedMap(new LinkedHashMap<String,String>() {
        protected boolean removeEldestEntry(Map.Entry<String,String> entry) { return size() > 4096; }
    });
    private volatile ServerClient home, space;
    private volatile long retryAfter;
    private volatile JSONArray recent = new JSONArray();
    private volatile long lastCheck;
    private boolean scheduled;
    private volatile long activeUntil;
    void active() {
        activeUntil = android.os.SystemClock.elapsedRealtime()+35000;
        refresh();
    }
    volatile JSONArray providers = new JSONArray();
    ServerLibrary(Context context, MediaEngine engine) {
        this.context = context;
        this.engine = engine;
        prefs = context.getSharedPreferences("banana_server",Context.MODE_PRIVATE);
        index = new FilmIndex(context);
        online = site("@banana", R.string.media_cloud);
        cached = site("@index", R.string.media_cached_content);
        restricted = site("@space", R.string.server_private);
        attach();
    }
    private Site site(String key,int label) {
        return new Site(body("key",key,"name",context.getString(label),"type",-1),"");
    }
    synchronized void attach() {
        String token = prefs.getString("token","");
        if (home != null && home.token.equals(token)) return;
        if (home != null) sync.execute(index::clear);
        lock();
        ids.clear();
        recent = new JSONArray();
        home = token.isEmpty() ? null : new ServerClient(prefs.getString("url",""),token);
        lastCheck = retryAfter = 0;
    }
    void forget() {
        prefs.edit().clear().apply();
        attach();
    }
    boolean paired() { return home != null; }
    boolean unlocked() { return space != null; }
    private final Set<String> favorites = ConcurrentHashMap.newKeySet();
    boolean favorite(String id) { return favorites.contains(id); }
    void favorite(Site site,String id,boolean value) throws Exception {
        client(site).request("favorite",body("id",id,"enabled",value));
        if (value) favorites.add(id); else favorites.remove(id);
    }
    void lock() {
        space = null;
        favorites.clear();
    }
    void unlock(String pin) throws Exception {
        ServerClient c = home;
        ServerClient next = new ServerClient(c.base,c.token);
        next.grant = c.request("account",body("action","unlock","pin",pin)).getString("grant");
        if (c == home && !next.grant.isEmpty()) space = next;
    }
    boolean available() { return paired() && android.os.SystemClock.elapsedRealtime() >= retryAfter; }
    private void offline() { retryAfter = android.os.SystemClock.elapsedRealtime()+15000; }
    private ServerClient client(Site source) throws java.io.IOException {
        ServerClient c = source == restricted ? space : home;
        if (c == null) throw new java.io.IOException();
        return c;
    }
    synchronized void refresh() {
        if (scheduled || !paired()) return;
        scheduled = true;
        sync.execute(this::tick);
    }
    private void tick() {
        boolean more = false;
        ServerClient c = home;
        try {
            if (c == null) return;
            long now = android.os.SystemClock.elapsedRealtime();
            if (lastCheck == 0 || now-lastCheck > 60000 || retryAfter!=0) {
                JSONObject sources = c.request("sources",null);
                if (c != home) return;
                retryAfter = 0;
                providers = sources.optJSONArray("sources");
                JSONObject v = sources.optJSONObject("sourceVersion");
                if (engine.autoRefresh() && v != null && v.optLong("revision") > engine.bundleRevision())
                    engine.acceptCatalog(c.request("source-bundle",null));
                lastCheck = now;
                flush(c);
                JSONArray history = c.request("catalog?tv=1&view=recent",null).getJSONArray("items");
                if (c == home) recent = history;
            }
            if (c == home && engine.usingBuiltIn() && engine.bundleRevision()>0) {
                String owner = MediaEngine.digest("SHA-256",c.token.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                try { more = index.pull(c,owner); }
                catch (java.io.IOException unsupported) { /* Older servers still supply live pages. */ }
            }
        } catch (ServerClient.Revoked denied) {
            if (c == home) forget();
        } catch (Exception failure) {
            lastCheck = 0;
            offline();
        } finally {
            synchronized (this) {
                scheduled = false;
                if (more && c == home && android.os.SystemClock.elapsedRealtime() < activeUntil) {
                    scheduled = true;
                    sync.schedule(this::tick,350,TimeUnit.MILLISECONDS);
                }
            }
        }
    }
    void bootstrap() {
        ServerClient c = home;
        if (c == null || !available() || !engine.usingBuiltIn() || engine.bundleRevision()>0 || !engine.autoRefresh()) return;
        try { engine.acceptCatalog(c.request("source-bundle",null)); }
        catch (Exception unavailable) { /* The native catalog works without pairing. */ }
    }
    private String category(String query) {
        for (int i=0; i<MediaCategories.IDS.length; i++)
            if (MediaCategories.IDS[i].equals(MediaCategories.section(query))) return context.getString(MediaCategories.LABELS[i]);
        return "";
    }
    Page page(Site source,MediaCatalog.Mode mode,String query,int page) throws Exception {
        String search = mode == MediaCatalog.Mode.SEARCH ? query : "";
        String category = mode == MediaCatalog.Mode.CATEGORY ? category(query) : "";
        String genre = mode == MediaCatalog.Mode.CATEGORY ? MediaCategories.genre(query) : "";
        JSONArray items;
        boolean more;
        if (source == cached) {
            items = index.find(category,genre,search,page);
            more = items.length()>40;
            if (more) items.remove(40);
        } else {
            String path = "catalog?tv=1&page="+page+"&q="+Uri.encode(search)+"&category="+Uri.encode(category)
                    +"&genre="+Uri.encode(genre)+"&view="+(mode==MediaCatalog.Mode.FAVORITES?"favorites":"all");
            try {
                JSONObject response = client(source).request(path,null);
                items = response.getJSONArray("items");
                more = response.optBoolean("hasMore");
                retryAfter = 0;
            } catch (java.net.ConnectException | java.net.SocketTimeoutException | java.net.NoRouteToHostException e) {
                offline();
                throw e;
            }
        }
        JSONArray rows = new JSONArray();
        for (int i=0;i<items.length();i++) {
            JSONObject item = items.getJSONObject(i);
            if ("live".equals(item.optString("kind"))) continue;
            if (item.optInt("favorite") == 1) favorites.add(item.optString("id"));
            JSONObject wire = card(item,source);
            JSONObject ref = source == restricted ? null : item.optJSONObject("direct");
            if (ref!=null && engine.usingBuiltIn() && engine.bundleRevision()>0) {
                try {
                    Site local = engine.site(ref.getString("site"));
                    if (local.type<0 || !engine.enabled(local)) continue;
                    String key = ref.getString("key");
                    ids.put(local.key+"\n"+key,item.getString("id"));
                    wire.put("localSite",local.key).put("localKey",key);
                } catch (MediaEngine.Failure missing) { /* An older TV package can still use the server. */ }
            }
            if (source != cached || wire.has("localSite")) rows.put(wire);
        }
        return new Page(body("list",rows,"page",page,"pagecount",more?page+1:page));
    }
    private JSONObject card(JSONObject item, Site site) {
        JSONObject direct = item.optJSONObject("direct");
        String image = direct == null ? "" : direct.optString("image");
        if (image.isEmpty() && item.optBoolean("hasCover"))
            image = "banana:"+site.key+":"+item.optString("id");
        String rating = item.optDouble("score",0)>0 ? item.optString("ratingSource")+" "+item.optString("score") : "";
        return body("vod_id",item.optString("id"),"vod_name",item.optString("name"),"vod_pic",image,
                "vod_area",item.optString("area"),"vod_score",item.optDouble("score",0),
                "vod_class",item.optString("genre"),"vod_year",item.optString("year"),"type_name",item.optString("category"),"vod_remarks",rating);
    }
    android.graphics.Bitmap cover(String url) throws Exception {
        String[] parts = url.split(":",3);
        return client(engine.site(parts[1])).cover(parts[2]);
    }
    Movie detail(Site site,String id) throws Exception {
        JSONObject item = client(site).request("detail",body("id",id));
        Movie movie = new Movie(card(item,site));
        JSONArray episodes = item.getJSONArray("episodes");
        Map<String,Line> lines = new LinkedHashMap<>();
        for (int e=0;e<episodes.length();e++) {
            JSONObject episode = episodes.getJSONObject(e);
            JSONArray choices = episode.getJSONArray("lines");
            for (int j=0;j<choices.length();j++) {
                String label = choices.optString(j);
                Line line = lines.computeIfAbsent(String.valueOf(j),k->new Line(label));
                line.episodes.add(new Episode(episode.optString("name"),e+":"+j));
            }
        }
        movie.lines.addAll(lines.values());
        return movie;
    }
    JSONObject resolve(Site site,Movie movie,int line,int episode) throws Exception {
        String[] ref = movie.lines.get(line).episodes.get(episode).id.split(":");
        ServerClient c = client(site);
        JSONObject stream = c.request("play",body("id",movie.id,"episode",Integer.parseInt(ref[0]),"line",Integer.parseInt(ref[1])));
        String url = stream.getString("url");
        if (url.startsWith("/stream/")) url = c.base+url;
        if (!url.startsWith("https://") && !url.startsWith("http://")) throw new java.io.IOException();
        String format = stream.optBoolean("hls") ? "hls" : "";
        String direct = stream.optString("directUrl");
        if (site == online && direct.startsWith("https://") && stream.getString("url").startsWith("/stream/")) {
            int timeout = Math.max(2000, Math.min(10000, stream.optInt("directTimeoutMs", 6000)));
            return body("url",direct,"format",format,"relay",url,"directTimeoutMs",timeout);
        }
        return body("url",url,"format",format);
    }
    String id(Site site,String key) {
        if (site == online || site == restricted) return key;
        return engine.usingBuiltIn() ? ids.getOrDefault(site.key+"\n"+key,"") : "";
    }
    void progress(Site site,Movie movie,int line,int episode,long position) {
        ServerClient c = site == restricted ? space : home;
        if (c == null) return;
        int number = site.type<0 ? Integer.parseInt(movie.lines.get(line).episodes.get(episode).id.split(":")[0]) : episode;
        long time = System.currentTimeMillis();
        sync.execute(()->{
            if (c != home && c != space) return;
            String remote = id(site,movie.id);
            if (remote.isEmpty() && engine.usingBuiltIn() && engine.bundleRevision()>0) remote = index.remoteId(site.key,movie.id);
            if (remote.isEmpty()) return;
            JSONObject data = body("id",remote,"episode",number,"seconds",position/1000.0,"playedAt",time,"direct",site.type>=0);
            if (site != restricted) prefs.edit().putString("pending:"+remote,data.toString()).apply();
            if (available()) upload(c,data);
            if (c == home && retryAfter!=0 && available()) refresh();
        });
    }
    private void upload(ServerClient c,JSONObject data) {
        try {
            c.request("progress",data);
            if (c == home) prefs.edit().remove("pending:"+data.optString("id")).apply();
        } catch (java.net.ConnectException | java.net.SocketTimeoutException | java.net.NoRouteToHostException unavailable) {
            offline();
        } catch (Exception ignored) { /* Retry home progress after reconnect. */ }
    }
    private void flush(ServerClient c) throws Exception {
        for (Map.Entry<String,?> entry : prefs.getAll().entrySet())
            if (entry.getKey().startsWith("pending:") && c == home && available())
                upload(c,new JSONObject(entry.getValue().toString()));
    }
    JSONArray merge(JSONArray local) {
        if (unlocked()) return new JSONArray();
        List<JSONObject> list = new ArrayList<>();
        for (int i=0;i<local.length();i++) list.add(local.optJSONObject(i));
        JSONArray history = recent;
        for (int i=0;paired() && i<history.length();i++) {
            JSONObject r = history.optJSONObject(i);
            JSONObject d = r.optJSONObject("direct");
            String key = online.key, id = r.optString("id");
            if (d!=null && engine.usingBuiltIn() && engine.bundleRevision()>0) {
                try {
                    Site site = engine.site(d.optString("site"));
                    if (!engine.enabled(site)) continue;
                    key = site.key; id = d.optString("key");
                    ids.put(key+"\n"+id,r.optString("id"));
                } catch (Exception ignored) { }
            }
            if (online.key.equals(key) && !available()) continue;
            list.add(body("site",key,"id",id,"title",r.optString("name"),"line",0,"episode",r.optInt("episode"),
                "position",(long)(r.optDouble("seconds")*1000),"playedAt",r.optLong("updated"),"poster",card(r,online).optString("vod_pic")));
        }
        list.sort((a,b)->Long.compare(b.optLong("playedAt"),a.optLong("playedAt")));
        Set<String> seen = new HashSet<>();
        JSONArray result = new JSONArray();
        for (JSONObject r:list) if (seen.add(r.optString("site")+"\n"+r.optString("id"))) result.put(r);
        return result;
    }
}
