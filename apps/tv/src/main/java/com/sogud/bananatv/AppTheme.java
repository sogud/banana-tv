package com.sogud.bananatv;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.util.AtomicFile;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;

/** App-only appearance shared by the Home and media processes. */
public final class AppTheme {
    public static final int SYSTEM = 0, DAY = 1, NIGHT = 2;
    private AppTheme() { }

    private static AtomicFile store(Context context) {
        return new AtomicFile(new File(context.getFilesDir(), "appearance_mode"));
    }
    public static int mode(Context context) {
        try (FileInputStream input = store(context).openRead()) {
            int mode = input.read() - '0';
            return mode >= SYSTEM && mode <= NIGHT ? mode : SYSTEM;
        } catch (IOException missing) { return SYSTEM; }
    }
    public static String label(Context context) {
        return context.getResources().getStringArray(R.array.appearance_modes)[mode(context)];
    }
    public static boolean setMode(Context context, int mode) {
        if (mode < SYSTEM || mode > NIGHT) throw new IllegalArgumentException("Unknown appearance mode");
        AtomicFile store = store(context); FileOutputStream output = null;
        try {
            output = store.startWrite(); output.write('0' + mode); store.finishWrite(output); return true;
        } catch (IOException error) {
            store.failWrite(output); Toast.makeText(context, R.string.appearance_mode_failed, Toast.LENGTH_SHORT).show(); return false;
        }
    }
    private static int requestedNight(Context context) {
        int mode = mode(context);
        if (mode == DAY) return Configuration.UI_MODE_NIGHT_NO;
        if (mode == NIGHT) return Configuration.UI_MODE_NIGHT_YES;
        int system = context.getApplicationContext().getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return system == Configuration.UI_MODE_NIGHT_YES ? system : Configuration.UI_MODE_NIGHT_NO;
    }
    /** Resolve fixed modes before Android creates the Activity theme and resources. */
    public static Context wrap(Context base) {
        if (mode(base) == SYSTEM) return base;
        Configuration configuration = new Configuration(base.getResources().getConfiguration());
        configuration.uiMode = (configuration.uiMode & ~Configuration.UI_MODE_NIGHT_MASK) | requestedNight(base);
        return base.createConfigurationContext(configuration);
    }
    public static int apply(Activity activity) {
        int night = requestedNight(activity);
        activity.setTheme(night == Configuration.UI_MODE_NIGHT_YES ? R.style.Theme_TvHome : R.style.Theme_TvHome_Day);
        return (mode(activity) << 8) | night;
    }
    public static boolean changed(Context context, int appliedTheme) {
        return ((mode(context) << 8) | requestedNight(context)) != appliedTheme;
    }
    public static boolean isNight(Context context) {
        return (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }
}
