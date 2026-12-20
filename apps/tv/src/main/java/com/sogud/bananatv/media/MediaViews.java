package com.sogud.bananatv.media;

import android.app.Activity;
import com.sogud.bananatv.R;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

final class MediaViews {
    private MediaViews() { }
    static String time(long millis) {
        if (millis < 0) return "--:--";
        long seconds = millis / 1000;
        if (seconds >= 3600) return String.format(java.util.Locale.ROOT, "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60);
        return String.format(java.util.Locale.ROOT, "%02d:%02d", seconds / 60, seconds % 60);
    }
    static int dp(Activity activity, float value) { return Math.round(value * activity.getResources().getDisplayMetrics().density); }
    static GradientDrawable shape(int color, int radius) {
        GradientDrawable drawable = new GradientDrawable(); drawable.setColor(color); drawable.setCornerRadius(radius); return drawable;
    }
    static TextView text(Activity activity, String value, int size, int color) {
        TextView text = new TextView(activity); text.setText(value); text.setTextSize(size); text.setTextColor(color); return text;
    }
    static Button button(Activity activity, String label, Runnable action) {
        Button button = new Button(activity); button.setText(label); button.setTextSize(15); button.setAllCaps(false);
        button.setPadding(dp(activity, 18), 0, dp(activity, 18), 0); button.setMinHeight(dp(activity, 44));
        button.setBackgroundResource(R.drawable.panel_button_bg);
        button.setTextColor(activity.getColorStateList(R.color.panel_button_text));
        button.setOnFocusChangeListener((view, focused) -> {
            float scale = focused ? 1.035f : 1f;
            if (android.animation.ValueAnimator.areAnimatorsEnabled()) view.animate().scaleX(scale).scaleY(scale).setDuration(130).start();
            else { view.setScaleX(scale); view.setScaleY(scale); }
        });
        button.setOnClickListener(view -> action.run()); return button;
    }
    static LinearLayout row(Activity activity) {
        LinearLayout row = new LinearLayout(activity); row.setOrientation(LinearLayout.HORIZONTAL); row.setGravity(android.view.Gravity.CENTER_VERTICAL); return row;
    }
    static void addButton(Activity activity, LinearLayout row, String text, Runnable action) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, dp(activity, 44)); params.setMargins(0, 0, dp(activity, 12), 0);
        row.addView(button(activity, text, action), params);
    }
    static LinearLayout pairing(Activity activity, String url, String description) {
        LinearLayout pairing = row(activity);
        try {
            com.google.zxing.common.BitMatrix matrix = new com.google.zxing.qrcode.QRCodeWriter().encode(url,
                    com.google.zxing.BarcodeFormat.QR_CODE, 320, 320);
            android.graphics.Bitmap bitmap = android.graphics.Bitmap.createBitmap(320, 320, android.graphics.Bitmap.Config.ARGB_8888);
            for (int y = 0; y < 320; y++) for (int x = 0; x < 320; x++) bitmap.setPixel(x, y, matrix.get(x, y) ? Color.BLACK : Color.WHITE);
            android.widget.ImageView image = new android.widget.ImageView(activity); image.setImageBitmap(bitmap);
            image.setContentDescription(description); image.setBackground(shape(Color.WHITE, dp(activity, 16))); image.setClipToOutline(true);
            pairing.addView(image, new LinearLayout.LayoutParams(dp(activity, 192), dp(activity, 192)));
        } catch (com.google.zxing.WriterException ignored) { }
        LinearLayout instructions = new LinearLayout(activity); instructions.setOrientation(LinearLayout.VERTICAL);
        instructions.setPadding(dp(activity, 28), 0, 0, 0);
        TextView detail = text(activity, description, 17, activity.getColor(R.color.ui_text_secondary));
        detail.setLineSpacing(dp(activity, 5), 1); instructions.addView(detail);
        TextView address = text(activity, url, 12, activity.getColor(R.color.ui_text_muted));
        address.setPadding(0, dp(activity, 20), 0, 0); instructions.addView(address);
        pairing.addView(instructions, new LinearLayout.LayoutParams(0, -2, 1));
        return pairing;
    }
}
