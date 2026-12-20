package com.sogud.bananatv;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.SoundPool;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;

final class UiSounds {
    private static SoundPool pool;
    private static int sound;
    private static volatile boolean ready;
    static void configure(View view) {
        boolean system = HomeOptions.text(view.getContext(), "ui_sounds", "system").equals("system");
        view.setSoundEffectsEnabled(system);
        if (view instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) configure(((ViewGroup) view).getChildAt(i));
        if (!system && pool == null && HomeOptions.text(view.getContext(), "ui_sounds", "system").equals("banana")) {
            pool = new SoundPool.Builder().setMaxStreams(2).setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build();
            pool.setOnLoadCompleteListener((ignored, sample, status) -> ready = status == 0);
            sound = pool.load(view.getContext().getApplicationContext(), R.raw.ui_focus, 1);
        }
    }
    static void key(Context context, KeyEvent event) {
        if (!ready || event.getAction() != KeyEvent.ACTION_DOWN || event.getRepeatCount() != 0
                || !HomeOptions.text(context, "ui_sounds", "system").equals("banana")) return;
        int key = event.getKeyCode();
        if (key >= KeyEvent.KEYCODE_DPAD_UP && key <= KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_BACK)
            pool.play(sound, .5f, .5f, 0, 0, 1f);
    }
    static final class Panel extends android.app.Dialog {
        Panel(Context context) { super(context); }
        @Override protected void onStart() { super.onStart(); configure(getWindow().getDecorView()); }
        @Override public boolean dispatchKeyEvent(KeyEvent event) { key(getContext(), event); return super.dispatchKeyEvent(event); }
    }
}
