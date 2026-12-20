package com.sogud.bananatv;

import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;

/** Device silhouettes are drawn locally; no third-party app artwork is bundled. */
final class InputLooks {
    static final String[] KEYS = {"default", "apple_tv", "playstation", "switch", "xbox", "computer", "set_top_box", "speaker"};
    static String device(Context context, String id) { return HomeOptions.text(context, "input_device:" + id, "default"); }
    static void device(Context context, String id, String value) {
        if (!java.util.Arrays.asList(KEYS).contains(value)) throw new IllegalArgumentException();
        HomeOptions.set(context, "input_device:" + id, value);
    }
    static Drawable artwork(Context context, String id) {
        String device = device(context, id);
        int index = java.util.Arrays.asList(KEYS).indexOf(device);
        int[] colors = {0xFF36586A, 0xFF33343A, 0xFF234C89, 0xFFA33036, 0xFF23613B, 0xFF3E6078, 0xFF79553A, 0xFF505365};
        Bitmap bitmap = Bitmap.createBitmap(320, 192, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap); canvas.drawColor(colors[Math.max(0, index)]);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG); paint.setColor(0xFFF5F6FA); paint.setStrokeWidth(6);
        if (device.equals("speaker")) {
            canvas.drawRoundRect(128, 36, 192, 156, 16, 16, paint);
            paint.setColor(colors[index]); canvas.drawCircle(160, 115, 18, paint); canvas.drawCircle(160, 64, 7, paint);
        } else if (device.equals("computer")) {
            canvas.drawRoundRect(85, 38, 235, 132, 10, 10, paint); canvas.drawRect(149, 132, 171, 148, paint); canvas.drawRoundRect(124, 148, 196, 155, 4, 4, paint);
            paint.setColor(colors[index]); canvas.drawRoundRect(92, 45, 228, 124, 5, 5, paint);
        } else if (device.equals("switch")) {
            canvas.drawRoundRect(72, 55, 248, 137, 24, 24, paint); paint.setColor(colors[index]); canvas.drawRect(110, 62, 210, 130, paint);
            canvas.drawCircle(92, 80, 7, paint); canvas.drawCircle(228, 111, 7, paint);
        } else if (device.equals("xbox") || device.equals("playstation")) {
            canvas.drawRoundRect(86, 60, 234, 136, 30, 30, paint); paint.setColor(colors[index]);
            canvas.drawRect(108, 91, 138, 97, paint); canvas.drawRect(120, 79, 126, 109, paint);
            canvas.drawCircle(202, 84, 5, paint); canvas.drawCircle(215, 99, 5, paint); canvas.drawCircle(189, 99, 5, paint); canvas.drawCircle(202, 114, 5, paint);
        } else {
            canvas.drawRoundRect(92, 58, 228, 134, device.equals("apple_tv") ? 23 : 12, device.equals("apple_tv") ? 23 : 12, paint);
            paint.setColor(colors[Math.max(0, index)]); canvas.drawCircle(207, 115, 4, paint);
        }
        return new BitmapDrawable(context.getResources(), bitmap);
    }
}
