package com.sogud.bananatv.media;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import static com.sogud.bananatv.media.ServerClient.body;

/** Disposable, account-scoped metadata only. Progress lives outside the cache. */
final class FilmIndex {
    private final File file;
    private SQLiteDatabase db;
    FilmIndex(Context context) { file = new File(context.getCacheDir(), "film-index.db"); }

    private SQLiteDatabase open() {
        if (db != null) return db;
        db = SQLiteDatabase.openOrCreateDatabase(file, null);
        db.execSQL("CREATE TABLE IF NOT EXISTS film(id TEXT PRIMARY KEY,site TEXT,k TEXT,name TEXT,category TEXT,year TEXT,genre TEXT,image TEXT,stamp INTEGER)");
        db.execSQL("CREATE INDEX IF NOT EXISTS recent ON film(category,stamp DESC,id)");
        db.execSQL("CREATE INDEX IF NOT EXISTS by_time ON film(stamp DESC)");
        db.execSQL("CREATE INDEX IF NOT EXISTS local ON film(site,k)");
        db.execSQL("CREATE TABLE IF NOT EXISTS state(owner TEXT,version INTEGER,after_id INTEGER)");
        return db;
    }
    synchronized void clear() {
        if (db != null) db.close();
        db = null;
        SQLiteDatabase.deleteDatabase(file);
    }
    synchronized long cursor(String owner) {
        try (Cursor c = open().rawQuery("SELECT owner,after_id FROM state", null)) {
            if (!c.moveToFirst()) return 0;
            if (owner.equals(c.getString(0))) return c.getLong(1);
        }
        clear();
        return 0;
    }
    boolean pull(ServerClient client, String owner) throws Exception {
        long after = cursor(owner);
        JSONObject page = client.request("tv-index?after=" + after, null);
        long next = page.getLong("cursor");
        JSONArray rows = page.getJSONArray("items");
        if (rows.length() > 800 || next < after || (next == after && page.getBoolean("more")))
            throw new java.io.IOException();
        synchronized (this) {
            if (after != cursor(owner)) return false;
            SQLiteDatabase data = open();
            long version = page.getLong("version");
            try (Cursor c = data.rawQuery("SELECT version FROM state", null)) {
                if (c.moveToFirst() && c.getLong(0) != version) {
                    data.execSQL("DELETE FROM film");
                    data.execSQL("DELETE FROM state");
                    return true;
                }
            }
            if (after == next && rows.length() == 0) return false;
            if (file.getUsableSpace() < 100L*1024*1024) return false;
            data.beginTransaction();
            try (SQLiteStatement add = data.compileStatement("INSERT OR REPLACE INTO film VALUES(?,?,?,?,?,?,?,?,?)")) {
                for (int i=0; i<rows.length(); i++) {
                    JSONArray r = rows.getJSONArray(i);
                    for (int j=0; j<8; j++) add.bindString(j+1,r.getString(j));
                    add.bindLong(9,r.getLong(8));
                    add.executeInsert();
                }
                data.execSQL("DELETE FROM state");
                data.execSQL("INSERT INTO state VALUES(?,?,?)",new Object[]{owner,version,next});
                // SQLite reuses freed pages without shrinking the file.
                long free = android.database.DatabaseUtils.longForQuery(data,"PRAGMA freelist_count",null);
                if (file.length() - free*data.getPageSize() > 270L*1024*1024)
                    data.execSQL("DELETE FROM film WHERE rowid IN (SELECT rowid FROM film ORDER BY stamp LIMIT 16000)");
                data.setTransactionSuccessful();
            } finally { data.endTransaction(); }
        }
        return page.optBoolean("more");
    }
    synchronized String remoteId(String site, String key) {
        try (Cursor c = open().rawQuery("SELECT id FROM film WHERE site=? AND k=? LIMIT 1",new String[]{site,key})) {
            return c.moveToFirst() ? c.getString(0) : "";
        }
    }
    synchronized JSONArray find(String category, String genre, String search, int page) {
        JSONArray result = new JSONArray();
        if (!file.exists()) return result;
        String sql = "SELECT id,site,k,name,category,year,image,genre FROM film WHERE 1";
        List<String> args = new ArrayList<>();
        if (!category.isEmpty()) { sql += " AND category=?"; args.add(category); }
        if (!genre.isEmpty()) { sql += " AND instr(genre,?)>0"; args.add(genre); }
        if (!search.isEmpty()) { sql += " AND instr(lower(name),lower(?))>0"; args.add(search); }
        sql += " ORDER BY stamp DESC,id LIMIT 41 OFFSET ?";
        args.add(String.valueOf((page-1)*40));
        try (Cursor c = open().rawQuery(sql,args.toArray(new String[0]))) {
            while (c.moveToNext()) result.put(body("id",c.getString(0),"name",c.getString(3),
                "category",c.getString(4),"year",c.getString(5),"genre",c.getString(7),"direct",
                body("site",c.getString(1),"key",c.getString(2),"image",c.getString(6))));
        }
        return result;
    }
}
