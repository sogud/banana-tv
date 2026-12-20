package com.sogud.bananatv.media;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import com.sogud.bananatv.AppTheme;
import com.sogud.bananatv.PhoneServer;
import com.sogud.bananatv.R;
import com.sogud.bananatv.source.SourceHttp;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import static com.sogud.bananatv.media.MediaViews.*;

/** Channel browsing shares the existing Media3 player, panels and phone pairing. */
public final class LiveActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService checking = Executors.newFixedThreadPool(3);
    private SourceHttp.Scope checks;
    private int checkGeneration, completed, passed;
    private SourceHttp.Scope request = new SourceHttp.Scope();
    private int generation, appliedTheme;
    private LiveTv store;
    private LiveTv.Catalog catalog = new LiveTv.Catalog();
    private Map<String, List<LiveTv.Programme>> guide = Collections.emptyMap();
    private final List<LiveTv.Channel> shown = new ArrayList<>();
    private String group = "all";
    private LinearLayout tabs, empty;
    private TextView status;
    private RecyclerView list;
    private Channels adapter;
    private PhoneServer phoneServer;
    private MediaPanel phoneDialog;
    private volatile String phoneState = "ready";
    private boolean autoPlay, resumed;

    @Override protected void attachBaseContext(android.content.Context base) { super.attachBaseContext(AppTheme.wrap(base)); }
    @Override public void onCreate(Bundle state) {
        appliedTheme = AppTheme.apply(this); super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        store = new LiveTv(this);
        autoPlay = state == null && !getIntent().getBooleanExtra("browse", false);
        group = state == null ? store.group() : state.getString("group", store.group());
        store.group(group);
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(getColor(R.color.ui_background)); root.setPadding(dp(this, 44), dp(this, 24), dp(this, 44), dp(this, 20));
        LinearLayout nav = row(this);
        TextView title = text(this, getString(R.string.live_title), 27, getColor(R.color.ui_text_primary));
        title.setTypeface(null, android.graphics.Typeface.BOLD); nav.addView(title, new LinearLayout.LayoutParams(0, dp(this, 54), 1));
        addButton(this, nav, getString(R.string.live_browse_settings), this::settings);
        addButton(this, nav, getString(R.string.live_back_media), this::finish); root.addView(nav);
        status = text(this, getString(R.string.media_loading), 15, getColor(R.color.ui_text_secondary));
        status.setPadding(0, dp(this, 12), 0, dp(this, 18)); root.addView(status);
        HorizontalScrollView scroll = new HorizontalScrollView(this); scroll.setHorizontalScrollBarEnabled(false);
        tabs = row(this); tabs.setPadding(0, 0, 0, dp(this, 14)); scroll.addView(tabs); root.addView(scroll);
        empty = new LinearLayout(this); empty.setOrientation(LinearLayout.VERTICAL); empty.setPadding(0, dp(this, 40), 0, 0); root.addView(empty);
        list = new RecyclerView(this); list.setLayoutManager(new LinearLayoutManager(this)); list.setItemAnimator(null);
        adapter = new Channels(); adapter.setHasStableIds(true); list.setAdapter(adapter); root.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root); load();
    }
    @Override protected void onResume() {
        super.onResume(); resumed = true;
        if (AppTheme.changed(this, appliedTheme)) { recreate(); return; }
        if (adapter != null && !catalog.channels.isEmpty()) { showChannels(); if (checks == null) checkChannels(); }
    }
    private void load() {
        int ticket = ++generation;
        worker.execute(() -> {
            try {
                LiveTv.Catalog cached = store.load();
                main.post(() -> {
                    if (!current(ticket)) return;
                    catalog = cached;
                    if (playOnEntry()) return;
                    render(); checkChannels();
                    if (!catalog.address.isEmpty() && System.currentTimeMillis() - catalog.updated > 86400000L) refresh();
                    else loadGuide(ticket, false);
                });
            } catch (Exception error) { main.post(() -> { if (current(ticket)) { render(); status.setText(R.string.live_load_failed); } }); }
        });
    }
    private boolean playOnEntry() {
        if (!autoPlay || catalog.channels.isEmpty()) return false;
        autoPlay = false;
        List<LiveTv.Channel> choices = store.channels(catalog, true);
        LiveTv.Channel channel = catalog.channel(store.last());
        if (channel == null || !choices.contains(channel) || !store.available(channel)) {
            LiveTv.Channel fallback = null;
            for (LiveTv.Channel item : choices) if (store.available(item)) { fallback = item; break; }
            if (fallback != null) channel = fallback;
            else if (channel == null || !choices.contains(channel)) channel = choices.isEmpty() ? null : choices.get(0);
        }
        if (channel == null) return false;
        play(channel); finish(); return true;
    }
    private boolean current(int ticket) { return !isDestroyed() && !isFinishing() && ticket == generation; }
    private void render() {
        tabs.removeAllViews();
        List<String> groups = store.groups(catalog);
        if (group.startsWith("group:") && !groups.contains(group.substring(6))) { group = "all"; store.group(group); }
        tab("all", getString(R.string.live_all)); tab("favorites", getString(R.string.live_favorites));
        tab("recent", getString(R.string.media_recent));
        for (String name : groups) tab("group:" + name, name);
        empty.removeAllViews();
        if (catalog.channels.isEmpty()) {
            empty.addView(text(this, getString(R.string.live_empty), 22, getColor(R.color.ui_text_primary)));
            TextView detail = text(this, getString(R.string.live_empty_description), 17, getColor(R.color.ui_text_secondary));
            detail.setPadding(0, dp(this, 14), 0, dp(this, 22)); empty.addView(detail);
            LinearLayout actions = row(this);
            addButton(this, actions, getString(R.string.live_scan), this::pair);
            addButton(this, actions, getString(R.string.live_enter), this::configuration); empty.addView(actions);
        }
        status.setText(catalog.channels.isEmpty() ? R.string.live_no_subscription : R.string.live_cached);
        showChannels();
        if (!catalog.channels.isEmpty()) status.setText(getString(R.string.live_count, shown.size()));
    }
    private void tab(String key, String label) {
        android.widget.Button button = button(this, label, () -> {
            cancelChecks(); group = key; store.group(key);
            for (int i = 0; i < tabs.getChildCount(); i++) tabs.getChildAt(i).setSelected(key.equals(tabs.getChildAt(i).getTag()));
            showChannels(); checkChannels();
        });
        button.setTag(key); button.setSelected(group.equals(key));
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-2, dp(this, 44)); size.rightMargin = dp(this, 12); tabs.addView(button, size);
    }
    private void showChannels() {
        shown.clear(); shown.addAll(store.channels(catalog, true));
        adapter.notifyDataSetChanged();
        empty.setVisibility(catalog.channels.isEmpty() || shown.isEmpty() ? View.VISIBLE : View.GONE);
        if (!catalog.channels.isEmpty() && shown.isEmpty()) {
            empty.removeAllViews(); empty.addView(text(this, getString(checks == null ? R.string.live_no_available : R.string.live_discovering), 20, getColor(R.color.ui_text_secondary)));
            if (checks == null) {
                empty.addView(button(this, getString(R.string.media_retry), this::retryChecks));
                empty.addView(button(this, getString(R.string.live_subscription), this::settings));
            }
        }
    }
    private void settings() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.live_browse_settings), null);
        panel.choice(getString(checks == null ? R.string.live_check_group : R.string.live_cancel_check), false, () -> { panel.dismiss(); retryChecks(); });
        try {
            LiveTv.Catalog bundled = store.bundled();
            if (!bundled.address.isEmpty()) panel.choice(getString(R.string.media_use_bundled_subscription), false, () -> {
                panel.dismiss(); importPlaylist(bundled.address, bundled.guide);
            });
        } catch (Exception ignored) { /* Runtime subscriptions remain available. */ }
        panel.choice(getString(R.string.live_scan), false, () -> { panel.dismiss(); pair(); });
        panel.choice(getString(R.string.live_enter), false, () -> { panel.dismiss(); configuration(); });
        panel.choice(getString(store.domesticOnly() ? R.string.live_domestic_on : R.string.live_domestic_off), false, () -> {
            cancelChecks(); store.domesticOnly(!store.domesticOnly()); panel.dismiss(); render(); checkChannels();
        });
        if (!catalog.address.isEmpty()) panel.choice(getString(R.string.live_refresh), false, () -> { panel.dismiss(); refresh(); });
        panel.show();
    }
    private void configuration() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.live_subscription), getString(R.string.live_import_description));
        EditText address = panel.input(getString(R.string.live_playlist_address), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        address.setSingleLine(false); address.setMinLines(2); address.setMaxLines(4);
        address.getLayoutParams().height = dp(this, 108);
        EditText epg = panel.input(getString(R.string.live_guide_address), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(catalog.address); epg.setText(catalog.guide);
        panel.action(getString(R.string.cancel), panel::dismiss);
        panel.action(getString(R.string.media_import), () -> {
            if (LiveTv.addresses(address.getText().toString()).isEmpty()
                    || (!epg.getText().toString().trim().isEmpty() && okhttp3.HttpUrl.parse(epg.getText().toString().trim()) == null)) {
                panel.error(getString(R.string.live_invalid_address)); return;
            }
            panel.dismiss(); importPlaylist(address.getText().toString(), epg.getText().toString());
        });
        panel.show();
    }
    private void refresh() {
        if (catalog.address.isEmpty()) { settings(); return; }
        importPlaylist(catalog.address, catalog.guide);
    }
    private void importPlaylist(String address, String epg) {
        cancelChecks();
        request.cancel(); request = new SourceHttp.Scope(); SourceHttp.Scope scope = request;
        int ticket = ++generation; status.setText(R.string.live_updating);
        worker.execute(() -> {
            try {
                LiveTv.Catalog downloaded = store.importPlaylist(address, epg, scope);
                main.post(() -> {
                    if (!current(ticket)) return;
                    phoneState = "saved"; catalog = downloaded; guide = Collections.emptyMap();
                    if (playOnEntry()) return;
                    render(); checkChannels(); loadGuide(ticket, true);
                });
            } catch (Exception error) {
                main.post(() -> {
                    if (!current(ticket)) return;
                    phoneState = "error"; status.setText(R.string.live_update_failed);
                });
            }
        });
    }
    private void cancelChecks() {
        checkGeneration++;
        if (checks != null) { checks.cancel(); checks = null; }
    }
    private void checkChannels() {
        if (checks != null) { cancelChecks(); status.setText(R.string.live_check_cancelled); return; }
        List<LiveTv.Channel> targets = store.channels(catalog, false);
        targets.removeIf(channel -> store.available(channel) || !store.needsCheck(channel));
        if (targets.size() > 32) targets = new ArrayList<>(targets.subList(0, 32));
        if (targets.isEmpty()) { showChannels(); status.setText(getString(R.string.live_count, shown.size())); return; }
        final List<LiveTv.Channel> batch = targets;
        checks = new SourceHttp.Scope(); SourceHttp.Scope scope = checks;
        int ticket = ++checkGeneration; completed = 0; passed = 0;
        status.setText(R.string.live_discovering); showChannels();
        for (LiveTv.Channel channel : batch) checking.execute(() -> {
            boolean reachable;
            try { reachable = store.check(channel, scope); }
            catch (Exception cancelled) { return; }
            boolean ok = reachable;
            main.post(() -> {
                if (isDestroyed() || ticket != checkGeneration) return;
                completed++; if (ok) passed++;
                showChannels();
                if (completed < batch.size()) status.setText(R.string.live_discovering);
                else {
                    checks = null; showChannels();
                    status.setText(getString(R.string.live_count, shown.size()));
                    main.postDelayed(() -> { if (resumed && ticket == checkGeneration) checkChannels(); }, 1000);
                }
            });
        });
    }
    private void retryChecks() {
        if (checks != null) { cancelChecks(); showChannels(); status.setText(R.string.live_check_cancelled); return; }
        for (LiveTv.Channel channel : store.channels(catalog, false)) {
            for (LiveTv.Stream stream : channel.streams) if (!store.usable(stream)) store.retry(stream);
        }
        checkChannels();
    }
    private void loadGuide(int ticket, boolean refresh) {
        if (catalog.guide.isEmpty()) return;
        LiveTv.Catalog snapshot = catalog; SourceHttp.Scope scope = request;
        worker.execute(() -> {
            try {
                Map<String, List<LiveTv.Programme>> cached = store.guide(snapshot, false, scope);
                main.post(() -> { if (current(ticket)) { guide = cached; adapter.notifyDataSetChanged(); } });
                if (!refresh && !store.guideNeedsRefresh(snapshot)) return;
                Map<String, List<LiveTv.Programme>> downloaded = store.guide(snapshot, true, scope);
                main.post(() -> { if (current(ticket)) { guide = downloaded; adapter.notifyDataSetChanged(); } });
            } catch (Exception error) {
                main.post(() -> { if (current(ticket)) status.setText(R.string.live_guide_failed); });
            }
        });
    }
    private void pair() {
        String address = PhoneServer.lanAddress(this);
        if (address == null) { Toast.makeText(this, R.string.phone_unavailable, Toast.LENGTH_LONG).show(); return; }
        if (phoneServer != null) phoneServer.stop(); phoneState = "ready";
        PhoneServer server = new PhoneServer(this, address, new PhoneServer.SourceHost() {
            @Override public String page() { return "live-phone.html"; }
            @Override public boolean valid(String address) { return !LiveTv.addresses(address).isEmpty(); }
            @Override public boolean submit(String url) { return submit(url, ""); }
            @Override public synchronized boolean submit(String url, String epg) {
                if (phoneState.equals("loading") || isDestroyed() || isFinishing()) return false;
                phoneState = "loading"; main.post(() -> importPlaylist(url, epg)); return true;
            }
            @Override public String state() { return phoneState; }
        });
        try { server.start(5000, true); phoneServer = server; }
        catch (java.io.IOException error) { Toast.makeText(this, R.string.phone_start_failed, Toast.LENGTH_LONG).show(); return; }
        MediaPanel dialog = new MediaPanel(this, getString(R.string.live_scan), null); dialog.width(620);
        dialog.content(pairing(this, server.url(), getString(R.string.live_scan_description)));
        dialog.action(getString(R.string.media_done), dialog::dismiss); phoneDialog = dialog;
        dialog.setOnDismissListener(ignored -> { server.stop(); if (phoneServer == server) phoneServer = null; if (phoneDialog == dialog) phoneDialog = null; });
        dialog.show(); main.postDelayed(() -> { if (phoneServer == server) dialog.dismiss(); }, 600000);
    }
    private void play(LiveTv.Channel channel) {
        startActivity(new Intent(this, MediaPlayerActivity.class).putExtra("live_channel", channel.id)
                .putExtra("live_auto", !getIntent().getBooleanExtra("browse", false)));
    }
    private final class Channels extends RecyclerView.Adapter<ChannelRow> {
        private final Map<String, Long> ids = new java.util.HashMap<>();
        @Override public ChannelRow onCreateViewHolder(android.view.ViewGroup parent, int type) {
            LinearLayout row = row(LiveActivity.this); row.setFocusable(true); row.setClickable(true);
            row.setPadding(dp(LiveActivity.this, 18), dp(LiveActivity.this, 10), dp(LiveActivity.this, 18), dp(LiveActivity.this, 10));
            row.setBackgroundResource(R.drawable.panel_button_bg);
            RecyclerView.LayoutParams size = new RecyclerView.LayoutParams(-1, dp(LiveActivity.this, 56)); size.bottomMargin = dp(LiveActivity.this, 6); row.setLayoutParams(size);
            TextView name = text(LiveActivity.this, "", 20, getColor(R.color.ui_text_primary)); name.setSingleLine(true);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END); row.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
            TextView programme = text(LiveActivity.this, "", 16, getColor(R.color.ui_text_secondary)); programme.setSingleLine(true);
            programme.setEllipsize(android.text.TextUtils.TruncateAt.END); row.addView(programme, new LinearLayout.LayoutParams(0, -2, 1));
            row.setOnFocusChangeListener((view, focused) -> {
                name.setTextColor(getColor(focused ? R.color.ui_focus_text : R.color.ui_text_primary));
                programme.setTextColor(getColor(focused ? R.color.ui_focus_text : R.color.ui_text_secondary));
            });
            return new ChannelRow(row, name, programme);
        }
        @Override public void onBindViewHolder(ChannelRow holder, int position) {
            LiveTv.Channel channel = shown.get(position);
            holder.name.setText((store.favorite(channel) ? "★  " : "") + channel.name);
            String programme = store.programme(channel, guide);
            holder.programme.setText(programme.equals(getString(R.string.live_no_programme)) ? channel.group : programme);
            holder.itemView.setOnClickListener(view -> play(channel));
            holder.itemView.setOnLongClickListener(view -> { store.toggleFavorite(channel); showChannels(); return true; });
            holder.itemView.setOnKeyListener((view, code, event) -> {
                if (code != KeyEvent.KEYCODE_MENU) return false;
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) { store.toggleFavorite(channel); showChannels(); }
                return true;
            });
        }
        @Override public int getItemCount() { return shown.size(); }
        @Override public long getItemId(int position) {
            String channel = shown.get(position).id;
            if (!ids.containsKey(channel)) ids.put(channel, (long) ids.size());
            return ids.get(channel);
        }
    }
    private static final class ChannelRow extends RecyclerView.ViewHolder {
        final TextView name, programme;
        ChannelRow(View view, TextView name, TextView programme) { super(view); this.name = name; this.programme = programme; }
    }
    @Override protected void onSaveInstanceState(Bundle state) { state.putString("group", group); super.onSaveInstanceState(state); }
    @Override protected void onStop() { resumed = false; cancelChecks(); if (phoneDialog != null) phoneDialog.dismiss(); super.onStop(); }
    @Override protected void onDestroy() {
        generation++; request.cancel(); checking.shutdownNow(); worker.shutdownNow(); main.removeCallbacksAndMessages(null); super.onDestroy();
    }
}
