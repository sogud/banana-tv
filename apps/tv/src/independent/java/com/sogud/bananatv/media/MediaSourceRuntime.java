package com.sogud.bananatv.media;

import android.app.Activity;
import android.content.Context;
import com.github.catvod.Runtime;
import com.github.catvod.crawler.Spider;
import com.github.catvod.net.Net;
import com.github.catvod.utils.Local;
import dalvik.system.DexClassLoader;
import java.util.function.Supplier;

/** Emulator candidate. Keeps the application's existing catalog and playback implementation. */
final class MediaSourceRuntime {
    interface Reader { String read(String address) throws Exception; }
    private static int port;

    MediaSourceRuntime(Context context, Supplier<Activity> activity) {
        Runtime.set(context);
        Runtime.setActivity(activity);
        Runtime.setToast(text -> { });
    }
    static ClassLoader classLoader() { return Spider.class.getClassLoader(); }
    static boolean isMissing(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof ClassNotFoundException) return true;
            if (cause.getCause() == cause) break;
        }
        return false;
    }
    static boolean pythonAvailable() { return true; }
    static boolean javascriptRequiresJar() { return false; }
    static boolean javascriptAvailable() { return true; }
    static void setProxyPort(int value) { port = value; }
    static int proxyPort() { return port; }
    static String proxyUrl() { return "http://127.0.0.1:" + port + "/proxy"; }
    void prepare(Spider spider, String key) {
        spider.net = new Net(null, key);
        spider.local = new Local(key);
    }
    Spider javascript(String address, String key, DexClassLoader loader, Reader reader) throws Exception {
        return new MediaScriptSource(address, key, reader);
    }
    Spider python(String address, String key, Reader reader) { return new MediaScriptSource(address, key, reader, true); }
    static void closeSpider(Spider spider) {
        try { spider.destroy(); } catch (RuntimeException ignored) { }
        finally { if (spider.net != null) spider.net.close(); }
    }
    void clear() { }
}
