package com.sogud.bananatv;

import android.content.Context;
import android.content.res.TypedArray;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;
import java.util.Calendar;

/** Small packaged previews keep the remote-controlled gallery independent of full-size textures. */
final class WallpaperAdapter extends RecyclerView.Adapter<WallpaperAdapter.Tile> {
    interface Listener {
        void select(int index);
        void selectSource(String id);
    }

    private final Context context;
    private final Listener listener;
    private final String[] names;
    private final int[] modes;
    private final int[] thumbnails;
    private final boolean[] ultraHd;
    private final int selected;
    private final MediaLibrary media;
    private final java.util.List<MediaLibrary.Item> extra;
    private static final java.util.concurrent.ExecutorService DECODER = java.util.concurrent.Executors.newFixedThreadPool(2);

    WallpaperAdapter(Context context, Listener listener) {
        this.context = context;
        this.listener = listener;
        media = new MediaLibrary(context);
        extra = media.items();
        extra.removeIf(item -> item.id.equals("legacy"));
        names = context.getResources().getStringArray(R.array.wallpaper_names);
        modes = context.getResources().getIntArray(R.array.wallpaper_modes);
        selected = LauncherPreferences.wallpaper(context);
        TypedArray resources = context.getResources().obtainTypedArray(R.array.wallpaper_thumbnails);
        thumbnails = new int[resources.length()];
        for (int i = 0; i < thumbnails.length; i++) thumbnails[i] = resources.getResourceId(i, 0);
        resources.recycle();
        TypedArray images = context.getResources().obtainTypedArray(R.array.wallpaper_images);
        ultraHd = new boolean[images.length()];
        for (int i = 0; i < ultraHd.length; i++) {
            android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeResource(context.getResources(), images.getResourceId(i, 0), bounds);
            ultraHd[i] = bounds.outWidth >= 3840 && bounds.outHeight >= 2160;
        }
        images.recycle();
    }

    @NonNull
    @Override
    public Tile onCreateViewHolder(@NonNull ViewGroup parent, int type) {
        LinearLayout card = new LinearLayout(context);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(4), dp(4), dp(4), dp(2));
        card.setBackgroundResource(R.drawable.wallpaper_tile);
        card.setFocusable(true);
        card.setFocusableInTouchMode(true);
        card.setClickable(true);
        card.setOnFocusChangeListener((view, focused) -> {
            float scale = focused ? 1.025f : 1f;
            if (android.animation.ValueAnimator.areAnimatorsEnabled()) {
                view.animate().scaleX(scale).scaleY(scale).setDuration(140).start();
            } else { view.setScaleX(scale); view.setScaleY(scale); }
        });
        card.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setClassName("android.widget.RadioButton");
                info.setCheckable(true);
                info.setChecked(host.isSelected());
            }
        });
        RecyclerView.LayoutParams item = new RecyclerView.LayoutParams(-1, -2);
        item.setMargins(dp(6), dp(6), dp(6), dp(8));
        card.setLayoutParams(item);
        ImageView image = new ImageView(context);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        GradientDrawable outline = new GradientDrawable();
        outline.setColor(Color.BLACK);
        outline.setCornerRadius(dp(11));
        image.setBackground(outline);
        image.setClipToOutline(true);
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout preview = new FrameLayout(context) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                int height = Math.round(View.MeasureSpec.getSize(widthSpec) * 9f / 16f);
                super.onMeasure(widthSpec, View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
            }
        };
        preview.addView(image, new FrameLayout.LayoutParams(-1, -1));
        TextView placeholder = new TextView(context);
        placeholder.setTextSize(13);
        placeholder.setTextColor(0xFFB7C5CE);
        placeholder.setGravity(Gravity.CENTER);
        placeholder.setLineSpacing(dp(5), 1f);
        placeholder.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        preview.addView(placeholder, new FrameLayout.LayoutParams(-1, -1));
        TextView badge = new TextView(context);
        badge.setText(R.string.wallpaper_selected_mark);
        badge.setTextSize(15);
        badge.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
        badge.setTextColor(Color.WHITE);
        badge.setGravity(Gravity.CENTER);
        GradientDrawable badgeBackground = new GradientDrawable();
        badgeBackground.setColor(0xD91B2730);
        badgeBackground.setShape(GradientDrawable.OVAL);
        badgeBackground.setStroke(dp(1), 0x99FFFFFF);
        badge.setBackground(badgeBackground);
        badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout.LayoutParams badgeSize = new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.BOTTOM | Gravity.END);
        badgeSize.setMargins(0, 0, dp(8), dp(8));
        preview.addView(badge, badgeSize);
        card.addView(preview, new LinearLayout.LayoutParams(-1, -2));
        TextView label = new TextView(context);
        label.setTextSize(13);
        label.setTextColor(context.getColor(R.color.gallery_text_secondary));
        label.setSingleLine(true);
        label.setEllipsize(android.text.TextUtils.TruncateAt.END);
        label.setGravity(Gravity.CENTER_VERTICAL);
        label.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        label.setPadding(dp(3), dp(2), dp(3), 0);
        card.addView(label, new LinearLayout.LayoutParams(-1, dp(26)));
        return new Tile(card, image, label, badge, placeholder);
    }

    @Override
    public void onBindViewHolder(@NonNull Tile tile, int position) {
        tile.placeholder.setVisibility(View.GONE);
        if (position >= names.length) {
            MediaLibrary.Item item = extra.get(position - names.length);
            tile.itemView.setTag(item.id);
            showSelection(tile, item.title, "", item.id.equals(media.selected()));
            tile.image.setImageDrawable(null);
            tile.placeholder.setText(R.string.wallpaper_preview_loading);
            tile.placeholder.setVisibility(View.VISIBLE);
            DECODER.execute(() -> {
                android.graphics.Bitmap bitmap = media.preview(item.id, 512, 288);
                context.getMainExecutor().execute(() -> {
                    if (!item.id.equals(tile.itemView.getTag())) { if (bitmap != null) bitmap.recycle(); return; }
                    tile.image.setImageBitmap(bitmap);
                    tile.placeholder.setText(previewHint(item.id));
                    tile.placeholder.setVisibility(bitmap == null ? View.VISIBLE : View.GONE);
                });
            });
            tile.itemView.setOnClickListener(view -> listener.selectSource(item.id));
            return;
        }
        tile.itemView.setTag(null);
        int mode = modes[position];
        String name = names[position];
        String detail = ultraHd[position] ? context.getString(R.string.wallpaper_4k) : "";
        if (ultraHd[position]) name += " · " + detail;
        if (mode >= WallpaperCatalog.AMBIENT) {
            Calendar now = Calendar.getInstance();
            int[] colors = AmbientColors.at(mode - WallpaperCatalog.AMBIENT,
                    now.get(Calendar.DAY_OF_YEAR), now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE));
            tile.image.setImageDrawable(new GradientDrawable(GradientDrawable.Orientation.TL_BR, colors));
            detail = context.getString(R.string.wallpaper_adaptive);
        } else {
            tile.image.setImageResource(thumbnails[position]);
            if (tile.image.getDrawable() == null) {
                tile.placeholder.setText(R.string.wallpaper_preview_failed);
                tile.placeholder.setVisibility(View.VISIBLE);
            }
            if (mode == WallpaperCatalog.VIDEO) {
                detail = context.getString(R.string.wallpaper_dynamic);
                if (VideoWallpaper.localFile(context, "wallpaper.mp4") != null) {
                    name = context.getString(R.string.wallpaper_local);
                }
            }
        }
        boolean checked = position == selected && media.selected().equals("legacy");
        showSelection(tile, name, detail, checked);
        tile.itemView.setOnClickListener(view -> listener.select(position));
    }

    private int previewHint(String id) {
        if (id.equals("daily:latest") && !media.hasStoredImage(id)) return R.string.wallpaper_daily_empty;
        if (id.equals("photos:rotate") && !media.hasStoredImage(id)) return R.string.wallpaper_photos_empty;
        if (id.equals("auto")) return R.string.wallpaper_app_preview;
        return R.string.wallpaper_preview_failed;
    }

    private void showSelection(Tile tile, String name, String detail, boolean checked) {
        tile.itemView.setSelected(checked);
        tile.label.setText(name);
        tile.badge.setVisibility(checked ? View.VISIBLE : View.GONE);
        tile.itemView.setContentDescription(name + (detail.isEmpty() ? "" : "，" + detail)
                + (checked ? "，" + context.getString(R.string.wallpaper_selected) : ""));
    }

    int selectedPosition() {
        String source = media.selected();
        if (!source.equals("legacy")) {
            for (int i = 0; i < extra.size(); i++) {
                if (extra.get(i).id.equals(source)) return names.length + i;
            }
        }
        return Math.max(0, Math.min(names.length - 1, selected));
    }

    @Override
    public int getItemCount() {
        return names.length + extra.size();
    }

    private int dp(int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    static final class Tile extends RecyclerView.ViewHolder {
        final ImageView image;
        final TextView label;
        final TextView badge;
        final TextView placeholder;

        Tile(View card, ImageView image, TextView label, TextView badge, TextView placeholder) {
            super(card);
            this.image = image;
            this.label = label;
            this.badge = badge;
            this.placeholder = placeholder;
        }
    }
}
