package com.sogud.bananatv;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Additional choices share the existing Home store; explicit settings survive upgrades. */
final class HomeOptions {
    private static Boolean lowMemoryDevice;
    static boolean lite(Context context) {
        String effect = text(context, "effects", "auto");
        if (!effect.equals("auto")) return effect.equals("lite");
        if (lowMemoryDevice == null) {
            android.app.ActivityManager manager = context.getSystemService(android.app.ActivityManager.class);
            android.app.ActivityManager.MemoryInfo memory = new android.app.ActivityManager.MemoryInfo();
            if (manager != null) manager.getMemoryInfo(memory);
            lowMemoryDevice = manager != null && (manager.isLowRamDevice() || memory.totalMem <= 3L * 1024 * 1024 * 1024);
        }
        return lowMemoryDevice;
    }
    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("home", Context.MODE_PRIVATE);
    }

    static String text(Context context, String key, String fallback) {
        return prefs(context).getString(key, fallback);
    }

    static boolean flag(Context context, String key, boolean fallback) {
        return prefs(context).getBoolean(key, fallback);
    }

    static String nameStyle(Context context) {
        return text(context, "name_style", "all");
    }

    static void set(Context context, String key, String value) {
        prefs(context).edit().putString(key, value).apply();
    }

    static void set(Context context, String key, boolean value) {
        prefs(context).edit().putBoolean(key, value).apply();
    }

    static int columns(Context context) {
        return text(context, "layout", "dock").equals("grid") ? 5 : 4;
    }

    static int homeRows(Context context, int itemCount) {
        if (text(context, "layout", "dock").equals("two_rows") && itemCount > columns(context)) return 2;
        return 1;
    }

    static Set<String> pinnedInputs(Context context) {
        return new HashSet<>(prefs(context).getStringSet("pinned_inputs", java.util.Collections.emptySet()));
    }

    static void pinInput(Context context, String id, boolean pin) {
        Set<String> ids = pinnedInputs(context);
        if (pin) ids.add(id); else ids.remove(id);
        prefs(context).edit().putStringSet("pinned_inputs", ids).apply();
    }

    static boolean validChoice(String key, String value) {
        String choices;
        switch (key) {
            case "effects": choices = "auto,full,lite"; break;
            case "home_plate": choices = "on,off"; break;
            case "aerial_quality": choices = "auto,1080,4k,dv"; break;
            case "ui_sounds": choices = "system,banana,off"; break;
            case "small_clock": choices = "left,right"; break;
            case "layout": choices = "dock,grid,two_rows"; break;
            case "name_style": choices = "hidden,focused,all"; break;
            case "screensaver_mode": choices = "wallpaper,aerial,photos,clock"; break;
            case "focus_style": choices = "standard,contrast"; break;
            default: return false;
        }
        return Arrays.asList(choices.split(",")).contains(value);
    }
}
