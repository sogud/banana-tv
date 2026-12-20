package com.sogud.bananatv.media;

import android.app.Activity;
import android.os.Bundle;
import android.view.WindowManager;
import fi.iki.elonen.NanoHTTPD;
import java.io.File;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.concurrent.Semaphore;
import org.json.JSONObject;
import org.json.JSONArray;
import static com.sogud.bananatv.media.MediaModels.*;

/** Enabled only in the private emulator build. The bridge cannot import
 * configurations, evaluate code or accept a network address from a client. */
public final class ProviderActivity extends Activity {
    private NanoHTTPD listener;
    private final Semaphore serial = new Semaphore(1);
    private volatile long started;
    private final HashMap<String,java.util.Set<String>> allowedSections=new HashMap<>();
    private MediaEngine engine;
    private final java.util.Set<String> initialized=new java.util.HashSet<>();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!getPackageName().endsWith(".provider") || !"ranchu".equals(android.os.Build.HARDWARE)) {
            finish();return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        MediaEngine.foreground(this);
        try {
            byte[] key=Files.readAllBytes(new File(getFilesDir(),"access").toPath());
            if(key.length<32)throw new IllegalStateException();
            engine=MediaEngine.get(this);
            engine.load();
            listener=new NanoHTTPD("127.0.0.1",18862){
                @Override public Response serve(IHTTPSession session) {
                    String token=session.getHeaders().get("x-provider-key");
                    if(token==null || !MessageDigest.isEqual(key,token.getBytes(StandardCharsets.UTF_8)))
                        return newFixedLengthResponse(Response.Status.FORBIDDEN,"text/plain","");
                    if(session.getUri().equals("/status")){
                        boolean hung=started>0 && android.os.SystemClock.elapsedRealtime()-started>50000;
                        return newFixedLengthResponse(hung?Response.Status.SERVICE_UNAVAILABLE:Response.Status.OK,"text/plain","ready");
                    }
                    if(!session.getUri().equals("/invoke")||session.getMethod()!=Method.POST||!serial.tryAcquire())
                        return newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE,"text/plain","");
                    started=android.os.SystemClock.elapsedRealtime();
                    try {
                        HashMap<String,String> files=new HashMap<>();
                        session.parseBody(files);
                        JSONObject result=invoke(new JSONObject(files.get("postData")));
                        return newFixedLengthResponse(Response.Status.OK,"application/json",result.toString());
                    }catch(Exception|LinkageError e){
                        return newFixedLengthResponse(Response.Status.INTERNAL_ERROR,"application/json",
                            "{\"error\":\""+e.getClass().getSimpleName()+"\"}");
                    }finally{started=0;serial.release();}
                }
            };
            listener.start(NanoHTTPD.SOCKET_READ_TIMEOUT,true);
        } catch(Exception e){finish();}
    }

    private JSONObject invoke(JSONObject job) throws Exception {
        Site site=engine.site(job.getString("site"));
        if((site.type!=3 && site.type!=1) || !site.searchable)throw new IllegalArgumentException();
        String op=job.getString("op");
        if(op.equals("sections") || (op.equals("section") && !allowedSections.containsKey(site.key))){
            JSONArray sections=new JSONArray();
            java.util.Set<String> ids=new java.util.HashSet<>();
            for(Category c:engine.categories(site,new MediaEngine.Cancellation())){
                if(c.id.isEmpty() || c.id.length()>256 || !ids.add(c.id))continue;
                sections.put(new JSONObject().put("id",c.id).put("name",c.name));
            }
            allowedSections.put(site.key,ids);
            if(op.equals("sections"))return new JSONObject().put("sections",sections);
        }
        boolean section=op.equals("section");
        if(op.equals("browse") || section){
            String query=job.optString("q");
            int page=job.optInt("page",1);
            if(page<1||page>100000)throw new IllegalArgumentException();
            Page data;
            if(section){
                String id=job.getString("section");
                if(!allowedSections.get(site.key).contains(id))throw new IllegalArgumentException();
                data=engine.category(site,id,page);
            }else{
                if(!query.isEmpty()&&initialized.add(site.key)){
                    try{engine.home(site);}catch(Exception ignored){ /* Search-only sources may not expose a feed. */ }
                }
                data=query.isEmpty()?engine.home(site):engine.search(site,query,page);
                if(query.isEmpty() && data.movies.isEmpty() && !data.categories.isEmpty())
                    data=engine.category(site,data.categories.get(0).id,page);
            }
            JSONArray items=new JSONArray();
            for(Movie movie:data.movies){
                if(movie.folder||movie.id.isEmpty()||movie.title.isEmpty())continue;
                items.put(new JSONObject().put("key",movie.id).put("name",movie.title)
                        .put("poster",movie.poster).put("year",movie.year).put("group",movie.type));
                if(!section&&items.length()>=60)break;
                if(items.length()>500)throw new IllegalStateException();
            }
            return new JSONObject().put("items",items).put("hasMore",!query.isEmpty()&&data.pages>page)
                    .put("page",data.wire.optInt("page",0)).put("pages",data.wire.optInt("pagecount",0))
                    .put("total",data.wire.optInt("total",0));
        }
        Movie movie=engine.detail(site,job.getString("id"));
        if(op.equals("resolve")){
            JSONObject media=engine.resolve(site,movie,job.getInt("line"),job.getInt("episode"));
            java.net.URI url=new java.net.URI(media.getString("url"));
            if("application/dash+xml".equals(media.optString("format")) && "http".equals(url.getScheme())
                    && ("127.0.0.1".equals(url.getHost()) || "localhost".equals(url.getHost()))
                    && url.getPort()==MediaSourceRuntime.proxyPort() && "/proxy".equals(url.getPath())){
                java.net.HttpURLConnection conn=(java.net.HttpURLConnection)url.toURL().openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setReadTimeout(10000);
                conn.setConnectTimeout(2000);
                try(java.io.InputStream in=conn.getInputStream()){
                    byte[] buffer=new byte[8192];
                    java.io.ByteArrayOutputStream xml=new java.io.ByteArrayOutputStream();
                    int n;
                    while((n=in.read(buffer))!=-1){
                        if(xml.size()+n>256*1024)throw new java.io.IOException();
                        xml.write(buffer,0,n);
                    }
                    return new JSONObject().put("manifest",xml.toString("UTF-8"))
                        .put("header",media.optJSONObject("header"));
                }finally{conn.disconnect();}
            }
            return new JSONObject().put("url",media.getString("url")).put("format",media.optString("format"))
                    .put("header",media.optJSONObject("header"));
        }
        if(!op.equals("detail"))throw new IllegalArgumentException();
        JSONArray lines=new JSONArray();
        for(Line line:movie.lines){
            JSONArray episodes=new JSONArray();
            for(Episode episode:line.episodes)episodes.put(episode.name);
            lines.put(new JSONObject().put("name",line.name).put("episodes",episodes));
        }
        return new JSONObject().put("lines",lines);
    }

    @Override protected void onDestroy(){
        if(listener!=null)listener.stop();
        MediaEngine.foreground(null);
        super.onDestroy();
    }
}
