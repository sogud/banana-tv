package com.sogud.bananatv;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.view.View;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One small backdrop per panel. Android 9 does not need a continuous blur or a video capture. */
public final class PanelMaterial extends Drawable {
    private static final ExecutorService BLUR = Executors.newSingleThreadExecutor();
    private final View surface;
    private final float radius;
    private final int overlay, fallback;
    private final Paint image = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint tint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Matrix matrix = new Matrix();
    private final Matrix alignment = new Matrix();
    private final RectF bounds = new RectF();
    private final int[] location = new int[2];
    private final int[] origin = new int[2];
    private int sourceWidth;

    private PanelMaterial(Activity activity, View surface, int cornerDp, boolean gallery) {
        this.surface = surface;
        float density = activity.getResources().getDisplayMetrics().density;
        radius = cornerDp * density;
        overlay = gallery ? 0xA018242D : activity.getColor(R.color.ui_panel_overlay);
        fallback = gallery ? 0xFF1B2630 : activity.getColor(R.color.ui_panel);
        edge.setColor(gallery ? 0x24FFFFFF : activity.getColor(R.color.ui_panel_border));
        edge.setStyle(Paint.Style.STROKE);
        edge.setStrokeWidth(density * .5f);
    }

    public static void apply(Activity activity, View surface, int cornerDp) {
        apply(activity, surface, cornerDp, false);
    }

    static void gallery(Activity activity, View surface) {
        apply(activity, surface, 22, true);
    }

    private static void apply(Activity activity, View surface, int cornerDp, boolean gallery) {
        PanelMaterial material = new PanelMaterial(activity, surface, cornerDp, gallery);
        surface.setBackground(material);
        View root = activity.getWindow().getDecorView();
        if (HomeOptions.text(activity, "effects", "auto").equals("lite")
                || root.getWidth() == 0 || root.getHeight() == 0) return;
        int width = 192;
        int height = Math.max(1, root.getHeight() * width / root.getWidth());
        Bitmap snapshot = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(snapshot);
        canvas.scale((float) width / root.getWidth(), (float) height / root.getHeight());
        root.draw(canvas);
        material.sourceWidth = root.getWidth();
        root.getLocationOnScreen(material.origin);
        BLUR.execute(() -> {
            Bitmap blurred = WallpaperMaterial.blur(snapshot);
            if (blurred != snapshot) snapshot.recycle();
            surface.post(() -> {
                if (surface.getBackground() != material) { blurred.recycle(); return; }
                material.image.setShader(new BitmapShader(blurred, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
                material.matrix.setScale((float) material.sourceWidth / blurred.getWidth(),
                        (float) material.sourceWidth / blurred.getWidth());
                material.invalidateSelf();
            });
        });
    }

    @Override public void draw(Canvas canvas) {
        bounds.set(getBounds());
        if (image.getShader() != null) {
            surface.getLocationOnScreen(location);
            alignment.set(matrix);
            alignment.postTranslate(origin[0] - location[0], origin[1] - location[1]);
            image.getShader().setLocalMatrix(alignment);
            canvas.drawRoundRect(bounds, radius, radius, image);
        }
        tint.setColor(image.getShader() == null ? fallback : overlay);
        canvas.drawRoundRect(bounds, radius, radius, tint);
        bounds.inset(edge.getStrokeWidth() / 2, edge.getStrokeWidth() / 2);
        canvas.drawRoundRect(bounds, radius, radius, edge);
    }

    @Override public void setAlpha(int alpha) { image.setAlpha(alpha); tint.setAlpha(alpha); edge.setAlpha(alpha); }
    @Override public void setColorFilter(ColorFilter filter) { image.setColorFilter(filter); }
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
