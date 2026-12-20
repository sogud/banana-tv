package com.sogud.bananatv.media;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class ServerClient {
    final String base;
    final String token;
    volatile String grant = "";
    static final class Locked extends IOException { }
    static final class Denied extends IOException { }
    android.graphics.Bitmap cover(String id) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(base+"/api/v1/cover").toURL().openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(3000);
            conn.setReadTimeout(9000);
            conn.setRequestProperty("Authorization","Bearer "+token);
            if (!grant.isEmpty()) conn.setRequestProperty("X-Space",grant);
            conn.setRequestProperty("Content-Type","application/json");
            conn.setDoOutput(true);
            try (OutputStream out=conn.getOutputStream()){out.write(body("id",id).toString().getBytes(StandardCharsets.UTF_8));}
            if (conn.getResponseCode()!=200) return null;
            try (InputStream in=conn.getInputStream()) {
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                byte[] buffer=new byte[8192];
                int count;
                while((count=in.read(buffer))!=-1){
                    if(bytes.size()+count>3*1024*1024)return null;
                    bytes.write(buffer,0,count);
                }
                android.graphics.ImageDecoder.Source source=android.graphics.ImageDecoder.createSource(
                        java.nio.ByteBuffer.wrap(bytes.toByteArray()));
                return android.graphics.ImageDecoder.decodeBitmap(source,(decoder,info,src)->{
                    int width=info.getSize().getWidth(),height=info.getSize().getHeight();
                    double scale=Math.min(1.0,600.0/Math.max(width,height));
                    decoder.setTargetSize(Math.max(1,(int)(width*scale)),Math.max(1,(int)(height*scale)));
                    decoder.setMemorySizePolicy(android.graphics.ImageDecoder.MEMORY_POLICY_LOW_RAM);
                    decoder.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
                });
            }
        } finally {conn.disconnect();}
    }

    ServerClient(String address, String token) {
        URI uri = URI.create(address.trim());
        if (uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null
                || uri.getFragment() != null || !uri.getPath().matches("/?")
                || !("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))) {
            throw new IllegalArgumentException();
        }
        this.base = uri.getScheme() + "://" + uri.getRawAuthority();
        this.token = token;
    }

    static JSONObject body(Object... fields) {
        JSONObject json = new JSONObject();
        try {
            for (int i = 0; i < fields.length; i += 2) json.put((String) fields[i], fields[i+1]);
        } catch (org.json.JSONException error) { throw new IllegalArgumentException(error); }
        return json;
    }

    static final class Revoked extends IOException { }

    JSONObject request(String path, JSONObject data) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(base + "/api/v1/" + path).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3000);
            boolean background = path.equals("progress") || path.startsWith("tv-index") ||
                    path.equals("sources") || path.equals("source-bundle");
            connection.setReadTimeout(background ? 4500 : 30000);
            if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (!grant.isEmpty() && !path.equals("account")) connection.setRequestProperty("X-Space",grant);
            if (data != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(data.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            if (status==423) throw new Locked();
            if (status==403 || status==410 || status==429) throw new Denied();
            if (status == 401 && !token.isEmpty()) throw new Revoked();
            if (status != 200) throw new IOException();
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int length;
                while ((length = in.read(buffer)) != -1) {
                    if (bytes.size() + length > 8388608) throw new IOException();
                    bytes.write(buffer, 0, length);
                }
                return new JSONObject(bytes.toString("UTF-8"));
            }
        } finally { connection.disconnect(); }
    }
}
