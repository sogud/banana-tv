package com.sogud.bananatv.media;

import android.app.Activity;
import android.content.Context;
import com.fongmi.quickjs.host.Host;
import com.github.catvod.Proxy;
import com.github.catvod.Runtime;
import com.github.catvod.crawler.Spider;
import com.github.catvod.net.Net;
import com.github.catvod.runtime.PythonRuntime;
import com.github.catvod.runtime.QuickJsRuntime;
import com.github.catvod.utils.Local;
import com.github.catvod.utils.RuntimeModule;
import dalvik.system.DexClassLoader;
import java.util.function.Supplier;

/** Reused source implementation; independent runtimes remain experimental. */
final class MediaSourceRuntime {
    interface Reader { String read(String address) throws Exception; }
    private static final Host HOST = new Host() {
        @Override public long getCallTimeout() { return 15000; }
    };
    private QuickJsRuntime.Session javascript;

    MediaSourceRuntime(Context context, Supplier<Activity> activity) {
        Runtime.set(context);
        Runtime.setActivity(activity);
        Runtime.setToast(text -> { /* Sources cannot overlay unsolicited messages on Home. */ });
    }
    static ClassLoader classLoader() { return RuntimeModule.getSpiderClassLoader(); }
    static boolean isMissing(Throwable error) { return RuntimeModule.MissingException.find(error) != null; }
    static boolean pythonAvailable() { return RuntimeModule.PYTHON.isInstalled(); }
    static boolean javascriptRequiresJar() { return true; }
    static boolean javascriptAvailable() { return RuntimeModule.QUICKJS.isInstalled(); }
    static void setProxyPort(int port) { Proxy.set(port); }
    static int proxyPort() { return Proxy.getPort(); }
    static String proxyUrl() { return Proxy.getUrl(true); }
    void prepare(Spider spider, String key) {
        spider.net = new Net(HOST, key);
        spider.local = new Local(key);
    }
    Spider javascript(String address, String key, DexClassLoader loader, Reader reader) throws Exception {
        if (javascript == null) javascript = RuntimeModule.QUICKJS.entry(QuickJsRuntime.class).session();
        return javascript.spider(address, loader, HOST);
    }
    Spider python(String address, String key, Reader reader) throws Exception {
        PythonRuntime python = RuntimeModule.PYTHON.entry(PythonRuntime.class);
        python.initialize();
        return python.spider(address, key, HOST, HOST::getUserAgent);
    }
    static void closeSpider(Spider spider) {
        try { spider.destroy(); } catch (RuntimeException ignored) { }
        finally {
            try { spider.js.close(); }
            finally { if (spider.net != null) spider.net.close(); }
        }
    }
    void clear() {
        if (javascript != null) javascript.clear();
        javascript = null;
    }
}
