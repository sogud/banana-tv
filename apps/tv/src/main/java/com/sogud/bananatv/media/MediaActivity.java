package com.sogud.bananatv.media;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Html;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.Button;
import android.widget.HorizontalScrollView;
import android.widget.GridLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.sogud.bananatv.R;
import com.sogud.bananatv.AppTheme;
import com.sogud.bananatv.PhoneServer;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.List;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Future;
import static com.sogud.bananatv.media.MediaModels.*;
import static com.sogud.bananatv.media.MediaViews.*;

/** TV-native browsing UI. All source execution stays off the main thread. */
public final class MediaActivity extends Activity {
    private static final int PLAYBACK_REQUEST = 1;
    private static final int CINEMA_ACCENT = 0xffa9d4ff;
    private int appliedTheme;
    @Override protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(AppTheme.wrap(base));
    }

    private final MediaWorkQueue worker = new MediaWorkQueue();
    private final java.util.concurrent.ExecutorService foregroundNetwork = java.util.concurrent.Executors.newFixedThreadPool(2);
    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaEngine engine;
    private LinearLayout content;
    private Runnable parent;
    private Runnable listing;
    private Runnable detailRefresh;
    private int generation;
    private Future<?> requestTask;
    private MediaEngine.Cancellation requestCancellation;
    private MediaCatalog.Library library = new MediaCatalog.Library();
    private LinearLayout categoryBar, navigation;
    private HorizontalScrollView genreScroll;
    private LinearLayout genreTabs;
    private final List<String> shownGenres = new ArrayList<>();
    private Button selectedTopCategory;
    private Button selectedCategory;
    private MediaCatalog catalog;
    private MediaCatalog detailLookup;
    private MediaCatalog.Group detailGroup;
    private boolean catalogVisible;
    private boolean recentVisible;
    private String recentFocus = "";
    private static final String RECENT = "recent";
    private boolean checkSourceUpdate = true;
    private boolean enteringPlayer, relock;
    private final java.util.concurrent.ExecutorService sourceUpdates = java.util.concurrent.Executors.newSingleThreadExecutor();
    private final MediaEngine.Cancellation sourceUpdateCancellation = new MediaEngine.Cancellation();
    private PhoneServer phoneServer;
    private MediaPanel phoneDialog;
    private volatile String phoneSourceState = "ready";
    private TextView catalogStatus, catalogFailures, catalogEmpty;
    private GridLayout catalogGrid;
    private LinearLayout catalogActions;
    private final Map<String, LinearLayout> catalogCards = new LinkedHashMap<>();
    private final Map<ImageView, String> posterUrls = new LinkedHashMap<>();
    private final java.util.Set<ImageView> visiblePosters = new java.util.LinkedHashSet<>();
    interface Work<T> { T run(MediaEngine.Cancellation cancellation) throws Exception; }
    interface Done<T> { void accept(T value); }

    @Override public void onCreate(Bundle state) {
        appliedTheme = AppTheme.apply(this);
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        engine = MediaEngine.get(this);
        home();
    }
    private final Runnable refreshServer = new Runnable() {
        public void run() {
            engine.server.active();
            main.postDelayed(this, 20000);
        }
    };
    @Override protected void onResume() {
        super.onResume();
        if (AppTheme.changed(this, appliedTheme)) { recreate(); return; }
        MediaEngine.foreground(this);
        enteringPlayer = false;
        if (relock) { relock=false; leaveSpace(); }
        main.removeCallbacks(refreshServer);
        main.postDelayed(refreshServer,1500);
        if (recentVisible) history();
        else if (catalogVisible && catalog != null && catalog.mode == MediaCatalog.Mode.HOME && !recentFocus.isEmpty()) {
            recentFocus = ""; restoreCatalog("");
        }
        else if (detailRefresh != null) detailRefresh.run();
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if(request==2){
            if(result==RESULT_OK){engine.server.attach(); home();}
            return;
        }
        if (request != PLAYBACK_REQUEST || result != RESULT_OK || data == null) return;
        String title = data.getStringExtra(MediaPlayerActivity.SEARCH_TITLE);
        if (title != null && !title.isBlank()) startSearch(title);
    }
    private void frame(String title) {
        MediaImages.cancelPending();
        for (ImageView poster : visiblePosters) { poster.setTag(null); poster.setImageDrawable(null); }
        posterUrls.clear(); visiblePosters.clear();
        cancelRequest(); catalogVisible = false; recentVisible = false; detailRefresh = null;
        cancelDetailLookup();
        generation++;
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(AppTheme.isNight(this) ? 0xff0e0f12 : 0xfffaf9f6);
        root.setPadding(dp(this, 44), dp(this, 14), dp(this, 44), dp(this, 20));
        LinearLayout nav = navigation = row(this);
        TextView name = text(this, title, 27, getColor(R.color.ui_text_primary)); name.setTypeface(null, android.graphics.Typeface.BOLD);
        if (title.equals(getString(R.string.media_title))) {
            name.setText("");
            name.setContentDescription(getString(R.string.cinema_brand));
            android.graphics.drawable.Drawable logo = getDrawable(R.drawable.banana_logo);
            logo.setBounds(0, 0, dp(this, 40), dp(this, 40));
            name.setCompoundDrawables(logo, null, null, null);
            name.setCompoundDrawablePadding(dp(this, 8));
        }
        nav.addView(name, new LinearLayout.LayoutParams(0, dp(this, 54), 1));
        if (engine.server.unlocked()) {
            addButton(this,nav,getString(R.string.server_lock),this::leaveSpace);
        } else if (engine.server.paired()) {
            addButton(this,nav,getString(R.string.server_private),this::unlockSpace);
        } else addButton(this,nav,getString(R.string.server_connect),this::pair);
        addButton(this, nav, getString(R.string.media_search), this::searchDialog);
        if (!engine.server.unlocked()) addButton(this, nav, getString(R.string.media_settings), this::settings);
        root.addView(nav);
        categoryBar = new LinearLayout(this); categoryBar.setOrientation(LinearLayout.VERTICAL);
        categoryBar.setClipToPadding(false); categoryBar.setPadding(0, dp(this, 6), 0, dp(this, 8));
        categoryBar.setVisibility(View.GONE); selectedCategory = null; selectedTopCategory = null;
        genreScroll = null; genreTabs = null; shownGenres.clear(); catalogGrid = null; root.addView(categoryBar);
        ScrollView scroll = new ScrollView(this); scroll.setFillViewport(true); scroll.setClipToPadding(false);
        scroll.setOnScrollChangeListener((view, x, y, oldX, oldY) -> refreshPosters());
        scroll.getViewTreeObserver().addOnGlobalLayoutListener(this::refreshPosters);
        content = new LinearLayout(this); content.setOrientation(LinearLayout.VERTICAL); content.setPadding(0, dp(this, 10), 0, dp(this, 12));
        scroll.addView(content); root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
    }
    private void message(String message) {
        content.removeAllViews(); TextView text = text(this, message, 19, getColor(R.color.ui_text_secondary));
        text.setPadding(0, dp(this, 30), 0, dp(this, 24)); content.addView(text);
    }
    private <T> void request(Work<T> action, Done<T> done) {
        request(action, done, () -> { });
    }
    private <T> void request(Work<T> action, Done<T> done, Runnable failureControls) {
        request(action, done, failureControls, worker);
    }
    private <T> void request(Work<T> action, Done<T> done, Runnable failureControls, java.util.concurrent.ExecutorService executor) {
        cancelRequest(); requestCancellation = new MediaEngine.Cancellation();
        MediaEngine.Cancellation cancellation = requestCancellation;
        int ticket = ++generation;
        message(getString(R.string.media_loading));
        Runnable work = () -> {
            try {
                T value = action.run(cancellation);
                main.post(() -> { if (!isDestroyed() && ticket == generation) done.accept(value); });
            } catch (Exception | LinkageError error) {
                main.post(() -> {
                    if (isDestroyed() || ticket != generation) return;
                    message(engine.error(error));
                    LinearLayout controls = row(this);
                    addButton(this, controls, getString(R.string.media_retry), () -> request(action, done, failureControls, executor));
                    addButton(this, controls, getString(R.string.media_settings), this::settings); content.addView(controls);
                    failureControls.run();
                });
            }
        };
        requestTask = executor == worker ? worker.submitFirst(work) : executor.submit(work);
    }
    private void cancelRequest() {
        if (requestCancellation != null) requestCancellation.cancel();
        if (requestTask != null) requestTask.cancel(true);
    }
    private void cancelCatalog() {
        if (catalog != null) catalog.cancel();
        catalog = null;
    }
    private void cancelDetailLookup() {
        if (detailLookup != null) detailLookup.cancel();
        detailLookup = null; detailGroup = null;
    }
    private void home() {
        cancelCatalog();
        parent = null; frame(getString(R.string.media_title));
        boolean update = checkSourceUpdate; checkSourceUpdate = false;
        request(cancellation -> {
            if (update) engine.applyPendingSourceUpdate();
            engine.installBundledCatalog();
            engine.server.bootstrap();
            engine.activateCatalogIfNeeded();
            if (engine.bundleRevision()==0) engine.seedBundledSubscription(cancellation);
            engine.load();
            cancellation.check();
            return engine.sites();
        }, sites -> {
            engine.server.refresh();
            if (!sites.isEmpty() || engine.server.paired()) showLibrary(""); else history();
            if (update) sourceUpdates.execute(() -> {
                try { engine.prefetchSourceUpdate(sourceUpdateCancellation); }
                catch (Exception ignored) { /* Keep the last valid local configuration. */ }
            });
        });
    }
    private void pair() {
        startActivityForResult(new Intent(this,ServerActivity.class),2);
    }
    private void leaveSpace() {
        engine.server.lock();
        library = new MediaCatalog.Library();
        home();
    }
    private void unlockSpace() {
        MediaPanel panel = new MediaPanel(this,getString(R.string.server_private),null);
        EditText pin = panel.input(getString(R.string.server_pin),InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        panel.action(getString(R.string.server_unlock),()->{
            String value = pin.getText().toString();
            pin.setText("");
            foregroundNetwork.execute(()->{
                try {
                    engine.server.unlock(value);
                    main.post(()->{
                        if (!panel.isShowing() || isDestroyed()) { engine.server.lock(); return; }
                        panel.dismiss();
                        showLibrary("space");
                    });
                } catch (Exception denied) { main.post(()->panel.error(getString(R.string.server_denied))); }
            });
        });
        panel.show();
    }
    private void settings() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_settings), null);
        if (engine.server.paired()) {
            panel.choice(getString(engine.server.available()?R.string.media_connected:R.string.media_disconnected),false,()->{
                panel.dismiss(); engine.server.refresh();
            });
            JSONArray providers=engine.server.providers;
            for (int i=0;providers!=null && i<providers.length();i++) {
                JSONObject source=providers.optJSONObject(i);
                String url=source.optString("loginUrl");
                if (!url.startsWith("https://")) continue;
                String label=getString(R.string.tv_login_site,source.optString("name"));
                panel.choice(label,false,()->{
                    panel.dismiss();
                    MediaPanel login=new MediaPanel(this,label,null);
                    login.content(pairing(this,url,getString(R.string.tv_login_scan)));
                    login.show();
                });
            }
            panel.choice(getString(R.string.server_forget),false,()->{
                panel.dismiss();
                MediaPanel confirm = new MediaPanel(this,getString(R.string.server_forget),null);
                confirm.choice(getString(R.string.cancel),false,confirm::dismiss);
                confirm.action(getString(R.string.server_disconnect),()->{confirm.dismiss(); engine.server.forget(); leaveSpace();});
                confirm.show();
            });
        } else panel.choice(getString(R.string.server_connect),false,()->{panel.dismiss();pair();});
        panel.choice(getString(R.string.media_content_sources), false, () -> { panel.dismiss(); manageSources(); });
        panel.choice(getString(R.string.media_source_config), false, () -> { panel.dismiss(); configuration(); });
        MediaSourceQuality quality = new MediaSourceQuality(this, engine);
        panel.choice(getString(quality.automatic() ? R.string.media_auto_source_on : R.string.media_auto_source_off), false,
                () -> { quality.automatic(!quality.automatic()); panel.dismiss(); settings(); });
        panel.choice(getString(R.string.appearance_mode_title) + "  " + AppTheme.label(this), false,
                () -> { panel.dismiss(); chooseTheme(); });
        panel.show();
    }
    private void chooseTheme() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.appearance_mode_title), null);
        String[] modes = getResources().getStringArray(R.array.appearance_modes);
        int selected = AppTheme.mode(this);
        for (int i = 0; i < modes.length; i++) {
            int mode = i;
            panel.choice(modes[i], selected == mode, () -> {
                if (AppTheme.setMode(this, mode)) { panel.dismiss(); recreate(); }
            });
        }
        panel.show();
    }
    private void manageSources() {
        List<Site> sites = engine.sites();
        if (sites.isEmpty()) { sourceDialog(); return; }
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_content_sources), getString(R.string.media_sources_description));
        java.util.Set<String> enabled = new java.util.HashSet<>();
        for (Site site : sites) {
            if (engine.enabled(site)) enabled.add(site.key);
            panel.toggle(site.name, engine.enabled(site), checked -> {
                if (checked) enabled.add(site.key); else enabled.remove(site.key);
            });
        }
        panel.action(getString(R.string.cancel), panel::dismiss);
        panel.action(getString(R.string.media_save), () -> {
            panel.dismiss(); cancelCatalog(); engine.enableSites(enabled); library = new MediaCatalog.Library(); home();
        });
        panel.show();
    }
    private void configuration() {
        List<String> names = new ArrayList<>(); List<Runnable> actions = new ArrayList<>();
        try {
            String bundled = engine.bundledSubscription();
            if (!bundled.isEmpty()) {
                names.add(getString(R.string.media_use_bundled_subscription));
                actions.add(() -> changeConfiguration(cancellation -> { engine.importSource(bundled, cancellation); return true; }));
            }
        } catch (Exception ignored) { /* A missing bundled file leaves runtime entry available. */ }
        if (!engine.usingBuiltIn()) {
            names.add(getString(R.string.media_use_builtin)); actions.add(() -> changeConfiguration(cancellation -> { engine.useBuiltIn(true); return true; }));
            names.add(getString(R.string.media_refresh_config)); actions.add(() -> changeConfiguration(cancellation -> { engine.refreshSource(cancellation); return true; }));
            names.add(getString(engine.autoRefresh() ? R.string.media_auto_refresh_on : R.string.media_auto_refresh_off));
            actions.add(() -> { engine.autoRefresh(!engine.autoRefresh()); configuration(); });
        } else if (engine.hasCustomSource()) {
            names.add(getString(R.string.media_use_custom)); actions.add(() -> changeConfiguration(cancellation -> { engine.useBuiltIn(false); return true; }));
        }
        names.add(getString(R.string.media_add_source)); actions.add(this::sourceDialog);
        names.add(getString(R.string.media_scan_source)); actions.add(this::phoneSourceDialog);
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_source_config), null);
        for (int i = 0; i < names.size(); i++) {
            Runnable action = actions.get(i);
            panel.choice(names.get(i), false, () -> { panel.dismiss(); action.run(); });
        }
        panel.show();
    }
    private void changeConfiguration(Work<Boolean> action) {
        cancelCatalog(); library = new MediaCatalog.Library(); parent = this::home; frame(getString(R.string.media_title));
        request(action, result -> home());
    }
    private void sourceDialog() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_add_source), getString(R.string.media_source_trust));
        EditText input = panel.input("https://…", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        panel.action(getString(R.string.cancel), panel::dismiss);
        panel.action(getString(R.string.media_import), () -> {
            String value = input.getText().toString().trim();
            if (value.isEmpty()) { panel.error(getString(R.string.media_invalid_address)); input.requestFocus(); return; }
            panel.dismiss(); changeConfiguration(cancellation -> { engine.importSource(value, cancellation); return true; });
        });
        panel.show();
    }
    private void phoneSourceDialog() {
        String address = PhoneServer.lanAddress(this);
        if (address == null) { android.widget.Toast.makeText(this, R.string.phone_unavailable, android.widget.Toast.LENGTH_LONG).show(); return; }
        if (phoneServer != null) phoneServer.stop();
        phoneSourceState = "ready";
        PhoneServer server = new PhoneServer(this, address, new PhoneServer.SourceHost() {
            @Override public synchronized boolean submit(String url) {
                if (phoneSourceState.equals("loading") || isDestroyed() || isFinishing()) return false;
                phoneSourceState = "loading";
                main.post(() -> {
                    cancelCatalog(); library = new MediaCatalog.Library(); parent = MediaActivity.this::home;
                    frame(getString(R.string.media_title));
                    request(cancellation -> { engine.importSource(url, cancellation); return true; }, result -> {
                        phoneSourceState = "saved"; home();
                    }, () -> phoneSourceState = "error");
                });
                return true;
            }
            @Override public String state() { return phoneSourceState; }
        });
        try { server.start(5000, true); phoneServer = server; }
        catch (java.io.IOException error) { android.widget.Toast.makeText(this, R.string.phone_start_failed, android.widget.Toast.LENGTH_LONG).show(); return; }
        MediaPanel dialog = new MediaPanel(this, getString(R.string.media_scan_source), null); dialog.width(620);
        dialog.content(pairing(this, server.url(), getString(R.string.media_scan_source_description)));
        dialog.action(getString(R.string.media_done), dialog::dismiss);
        phoneDialog = dialog;
        dialog.setOnDismissListener(ignored -> {
            server.stop(); if (phoneServer == server) phoneServer = null;
            if (phoneDialog == dialog) phoneDialog = null;
        });
        dialog.show();
        main.postDelayed(() -> { if (phoneServer == server) dialog.dismiss(); }, 10 * 60_000L);
    }
    private void searchDialog() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_search_all), null);
        EditText input = panel.input(getString(R.string.media_search_hint), InputType.TYPE_CLASS_TEXT);
        panel.action(getString(R.string.cancel), panel::dismiss);
        Runnable search = () -> {
            String word = input.getText().toString().trim(); if (word.isEmpty()) return;
            panel.dismiss(); startSearch(word);
        };
        panel.action(getString(R.string.media_search), search);
        input.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        input.setOnEditorActionListener((view, action, event) -> {
            if (action != android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH) return false;
            search.run(); return true;
        });
        panel.show();
    }
    private void categories(String active) {
        String section = RECENT.equals(active) ? RECENT : MediaCategories.section(active);
        LinearLayout tabs = row(this);
        addCategory(tabs, "", getString(R.string.cinema_home), section);
        for (int i = 0; i < MediaCategories.IDS.length; i++)
            addCategory(tabs, MediaCategories.IDS[i], getString(MediaCategories.LABELS[i]), section);
        addCategory(tabs, RECENT, getString(R.string.media_recent), section);
        if (engine.server.paired()) addCategory(tabs, "favorites", getString(R.string.server_favorites), section);
        selectedTopCategory = selectedCategory;
        if (selectedTopCategory != null) {
            for (int i=1; i<navigation.getChildCount(); i++)
                navigation.getChildAt(i).setNextFocusDownId(selectedTopCategory.getId());
        }
        categoryBar.addView(categoryScroll(tabs)); categoryBar.setVisibility(View.VISIBLE);
        if (!section.isEmpty() && !RECENT.equals(section) && !"favorites".equals(section)) {
            genreTabs = row(this); genreScroll = categoryScroll(genreTabs);
            genreScroll.setPadding(0, dp(this, 10), 0, 0); genreScroll.setVisibility(View.GONE);
            categoryBar.addView(genreScroll); updateGenres();
        }
    }
    private HorizontalScrollView categoryScroll(LinearLayout tabs) {
        HorizontalScrollView scroll = new HorizontalScrollView(this);
        scroll.setFocusable(false);
        scroll.setHorizontalScrollBarEnabled(false); scroll.setClipToPadding(false); scroll.addView(tabs);
        return scroll;
    }
    private void updateGenres() {
        if (genreTabs == null || catalog == null) return;
        String section = MediaCategories.section(catalog.query);
        List<String> available = new ArrayList<>();
        for (Site site : engine.enabledSites()) {
            List<Category> classes = library.categories.get(site.key);
            if (classes == null) continue;
            for (String name : MediaCategories.genres(site, section, classes))
                if (!available.contains(name)) available.add(name);
        }
        if (available.equals(shownGenres)) return;
        View focused = genreTabs.findFocus();
        String focusName = focused instanceof Button ? ((Button) focused).getText().toString() : "";
        shownGenres.clear(); shownGenres.addAll(available); genreTabs.removeAllViews();
        selectedCategory = selectedTopCategory;
        genreScroll.setVisibility(available.isEmpty() ? View.GONE : View.VISIBLE);
        if (available.isEmpty()) return;
        addCategory(genreTabs, section, getString(R.string.media_all_genres), catalog.query);
        for (String name : available) addCategory(genreTabs, section + ":" + name, name, catalog.query);
        for (int i = 0; i < genreTabs.getChildCount(); i++) {
            Button tab = (Button) genreTabs.getChildAt(i);
            tab.setNextFocusUpId(selectedTopCategory.getId());
            if (tab.getText().toString().equals(focusName)) tab.requestFocus();
        }
        selectedTopCategory.setNextFocusDownId(selectedCategory.getId());
        if (catalogGrid != null && catalogGrid.getChildCount() > 0) {
            selectedCategory.setNextFocusDownId(catalogGrid.getChildAt(0).getId());
            for (int i = 0; i < Math.min(5, catalogGrid.getChildCount()); i++)
                catalogGrid.getChildAt(i).setNextFocusUpId(selectedCategory.getId());
        }
    }
    private void addCategory(LinearLayout tabs, String id, String name, String active) {
        Button tab = button(this, name, () -> showLibrary(id));
        tab.setMinWidth(0); tab.setMinimumWidth(0); tab.setPadding(dp(this, 13), 0, dp(this, 13), 0);
        android.graphics.drawable.StateListDrawable states = new android.graphics.drawable.StateListDrawable();
        states.addState(new int[]{android.R.attr.state_focused}, shape(CINEMA_ACCENT, dp(this, 10)));
        states.addState(new int[]{android.R.attr.state_selected}, shape(getColor(R.color.ui_selected), dp(this, 10)));
        states.addState(new int[]{}, shape(Color.TRANSPARENT, 0));
        tab.setBackground(states);
        tab.setTextColor(new android.content.res.ColorStateList(new int[][]{{android.R.attr.state_focused},{}},
                new int[]{0xff0c1826, getColor(R.color.ui_text_primary)}));
        tab.setId(View.generateViewId()); tab.setSelected(id.equals(active));
        tab.setContentDescription(getString(R.string.media_category_label, name));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, dp(this, 44));
        params.setMargins(0, 0, dp(this, 12), 0); tabs.addView(tab, params);
        if (id.equals(active)) selectedCategory = tab;
    }
    private Button filterButton;
    private View firstRecent;
    private final Map<Integer, String> selection = new LinkedHashMap<>();
    private String[] options(Movie movie, int field) {
        if (field == R.string.cinema_score) return movie.score <= 0 ? new String[0] : new String[]{"7+", "8+", "8.5+", "9+"};
        String value = field == R.string.cinema_area ? movie.area : field == R.string.cinema_year ? movie.year
                : movie.genre.isEmpty() ? movie.type : movie.genre;
        return value.split("[,，/、\\s]+");
    }
    private boolean matches(Movie movie) {
        for (Map.Entry<Integer, String> entry : selection.entrySet()) {
            if (entry.getKey() == R.string.cinema_score) {
                if (movie.score < Double.parseDouble(entry.getValue().replace("+", ""))) return false;
            } else if (!java.util.Arrays.asList(options(movie, entry.getKey())).contains(entry.getValue())) return false;
        }
        return true;
    }
    private void chooseFilters() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.cinema_filter), getString(R.string.cinema_scope));
        for (int field : new int[]{R.string.cinema_area, R.string.cinema_genre, R.string.cinema_score, R.string.cinema_year}) {
            java.util.Set<String> values = new java.util.LinkedHashSet<>();
            for (MediaCatalog.Group group : catalog.results.groups.values()) {
                for (MediaCatalog.Reference source : group.sources)
                    for (String value : options(source.movie, field))
                        if (!value.isEmpty() && value.length() <= 24) values.add(value);
                if (values.size() >= 60 || (field == R.string.cinema_score && !values.isEmpty())) break;
            }
            if (values.isEmpty() && !selection.containsKey(field)) continue;
            panel.choice(getString(field) + "    " + selection.getOrDefault(field, getString(R.string.media_all_genres)),
                    selection.containsKey(field), () -> {
                panel.dismiss();
                MediaPanel choices = new MediaPanel(this, getString(field), null);
                choices.choice(getString(R.string.media_all_genres), !selection.containsKey(field), () -> {
                    choices.dismiss(); selection.remove(field); updateCatalog(); chooseFilters();
                });
                for (String value : values) choices.choice(value, value.equals(selection.get(field)), () -> {
                    choices.dismiss(); selection.put(field, value); updateCatalog(); chooseFilters();
                });
                choices.show();
            });
        }
        panel.action(getString(R.string.cinema_reset), () -> { selection.clear(); panel.dismiss(); updateCatalog(); });
        panel.action(getString(R.string.media_done), panel::dismiss);
        panel.show();
    }
    private int displayLimit = 60;
    private void showLibrary(String category) {
        displayLimit=60; selection.clear();
        if (engine.server.unlocked() && category.isEmpty()) category="space";
        if (RECENT.equals(category)) { history(); return; }
        cancelCatalog();
        MediaCatalog.Mode mode = category.isEmpty() ? MediaCatalog.Mode.HOME : "favorites".equals(category) ? MediaCatalog.Mode.FAVORITES : MediaCatalog.Mode.CATEGORY;
        catalog = new MediaCatalog(engine, worker, library, mode, category, () -> { if (catalogVisible) updateCatalog(); });
        restoreCatalog(""); catalog.load(false);
    }
    private LinearLayout movieCard(Movie movie, String image, String metadata, Runnable action) {
        LinearLayout card = new LinearLayout(this); card.setOrientation(LinearLayout.VERTICAL);
        card.setId(View.generateViewId());
        ImageView poster = new ImageView(this); poster.setScaleType(ImageView.ScaleType.CENTER_CROP);
        poster.setBackground(shape(getColor(R.color.ui_surface), dp(this, 12))); poster.setClipToOutline(true);
        card.addView(poster, new LinearLayout.LayoutParams(-1, dp(this, 208))); posterUrls.put(poster, image);
        TextView title = text(this, movie.title, 16, getColor(R.color.ui_text_primary));
        title.setPadding(dp(this, 6), dp(this, 8), dp(this, 6), 0);
        title.setMaxLines(1); title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        card.addView(title, new LinearLayout.LayoutParams(-1, dp(this, 34)));
        TextView subtitle = text(this, metadata, 13, getColor(R.color.ui_text_secondary)); subtitle.setSingleLine(true);
        subtitle.setPadding(dp(this, 6), 0, dp(this, 6), 0);
        card.addView(subtitle, new LinearLayout.LayoutParams(-1, dp(this, 24)));
        card.setFocusable(true); card.setClickable(true); card.setContentDescription(movie.title);
        card.setPadding(dp(this, 4), dp(this, 4), dp(this, 4), dp(this, 4));
        android.graphics.drawable.StateListDrawable focus = new android.graphics.drawable.StateListDrawable();
        android.graphics.drawable.GradientDrawable outline = shape(getColor(R.color.ui_surface), dp(this, 16));
        outline.setStroke(dp(this, 3), AppTheme.isNight(this) ? CINEMA_ACCENT : 0xff225a94);
        focus.addState(new int[]{android.R.attr.state_focused}, outline);
        focus.addState(new int[]{}, shape(Color.TRANSPARENT, dp(this, 16))); card.setBackground(focus);
        card.setOnClickListener(view -> action.run()); return card;
    }
    private GridLayout.LayoutParams cardLayout() {
        GridLayout.LayoutParams params = new GridLayout.LayoutParams();
        params.width = (getResources().getDisplayMetrics().widthPixels - dp(this, 88)) / 5 - dp(this, 16);
        params.setMargins(dp(this, 3), 0, dp(this, 13), dp(this, 24)); return params;
    }
    private void refreshPosters() {
        java.util.Set<ImageView> visible = new java.util.LinkedHashSet<>();
        android.graphics.Rect bounds = new android.graphics.Rect();
        boolean changed = false;
        for (Map.Entry<ImageView, String> entry : posterUrls.entrySet()) {
            ImageView poster = entry.getKey();
            if (poster.isAttachedToWindow() && poster.getGlobalVisibleRect(bounds)) {
                visible.add(poster);
                if (!entry.getValue().equals(poster.getTag())) changed = true;
            }
        }
        if (!changed && visible.equals(visiblePosters)) return;
        for (ImageView poster : visiblePosters) if (!visible.contains(poster)) {
            MediaImages.cancel(poster);
            poster.setTag(null); poster.setImageDrawable(null);
        }
        visiblePosters.clear(); visiblePosters.addAll(visible);
        for (ImageView poster : visible) {
            String url = posterUrls.get(poster);
            if (!url.equals(poster.getTag())) {
                MediaImages.cancel(poster);
                MediaImages.load(poster, url);
            }
        }
    }
    private void categoryNavigation(View card) {
        if (catalogVisible && filterButton != null) {
            card.setNextFocusUpId(filterButton.getId());
            return;
        }
        if (selectedCategory == null) return;
        card.setNextFocusUpId(selectedCategory.getId());
        card.setOnKeyListener((view, key, event) -> {
            if (key != android.view.KeyEvent.KEYCODE_DPAD_UP || selectedCategory == null) return false;
            if (event.getAction() == android.view.KeyEvent.ACTION_DOWN) selectedCategory.requestFocus();
            return true;
        });
    }
    private void startSearch(String word) {
        displayLimit=60; selection.clear();
        cancelCatalog();
        catalog = new MediaCatalog(engine, worker, library, MediaCatalog.Mode.SEARCH, word, () -> { if (catalogVisible) updateCatalog(); });
        restoreCatalog(""); catalog.load(false);
    }
    private void restoreCatalog(String focusKey) {
        boolean reload = catalog.stopped();
        if (reload) {
            MediaCatalog previous = catalog;
            catalog = new MediaCatalog(engine, worker, library, previous.mode, previous.query, () -> { if (catalogVisible) updateCatalog(); });
            catalog.results.groups.putAll(previous.results.groups);
        }
        boolean searching = catalog.mode == MediaCatalog.Mode.SEARCH;
        parent = searching || !catalog.query.isEmpty() ? () -> showLibrary("") : null;
        listing = () -> restoreCatalog(focusKey);
        frame(searching ? catalog.query : getString(R.string.media_title)); catalogVisible = true; catalogCards.clear();
        if (engine.server.unlocked() && !searching) parent=this::leaveSpace;
        if (!searching && !engine.server.unlocked()) {
            categories(catalog.query);
            Button focus = MediaCategories.genre(catalog.query).isEmpty() ? selectedTopCategory : selectedCategory;
            if (focus != null) focus.requestFocus();
        }
        firstRecent = null;
        if (catalog.mode == MediaCatalog.Mode.HOME) continueWatching();
        LinearLayout heading = row(this);
        heading.addView(text(this, getString(R.string.cinema_titles), 19, getColor(R.color.ui_text_primary)),
                new LinearLayout.LayoutParams(0, -2, 1));
        filterButton = button(this, getString(R.string.cinema_filter), this::chooseFilters);
        filterButton.setId(View.generateViewId());
        filterButton.setSingleLine(true);
        filterButton.setMaxWidth(getResources().getDisplayMetrics().widthPixels / 2);
        filterButton.setEllipsize(android.text.TextUtils.TruncateAt.END);
        heading.addView(filterButton, new LinearLayout.LayoutParams(-2, dp(this, 40)));
        heading.setPadding(0, 0, 0, dp(this, 10));
        content.addView(heading);
        if (firstRecent != null) {
            LinearLayout rail = (LinearLayout) firstRecent.getParent();
            for (int i = 0; i < rail.getChildCount(); i++) rail.getChildAt(i).setNextFocusDownId(filterButton.getId());
        }
        catalogStatus = text(this, "", 17, getColor(R.color.ui_text_secondary)); content.addView(catalogStatus);
        catalogFailures = text(this, "", 15, getColor(R.color.ui_text_secondary)); catalogFailures.setMaxLines(2);
        catalogFailures.setEllipsize(android.text.TextUtils.TruncateAt.END);
        catalogFailures.setPadding(0, dp(this, 8), 0, dp(this, 12)); content.addView(catalogFailures);
        catalogEmpty = text(this, "", 18, getColor(R.color.ui_text_secondary)); catalogEmpty.setVisibility(View.GONE); content.addView(catalogEmpty);
        catalogGrid = new GridLayout(this); catalogGrid.setColumnCount(5); content.addView(catalogGrid);
        catalogActions = row(this); content.addView(catalogActions); updateCatalog();
        View card = catalogCards.get(focusKey); if (card != null) card.post(card::requestFocus);
        if (reload) catalog.load(false);
    }
    private void updateCatalog() {
        if (catalog == null) return;
        updateGenres();
        boolean searching = catalog.mode == MediaCatalog.Mode.SEARCH;
        int status = catalog.loading() ? (searching ? R.string.media_search_progress : R.string.media_catalog_progress)
                : (searching ? R.string.media_search_complete : R.string.media_catalog_complete);
        int completed = catalog.completed;
        if (status == R.string.media_catalog_complete) catalogStatus.setText(getString(status, catalog.results.groups.size()));
        else catalogStatus.setText(getString(status, completed, catalog.total(), catalog.results.groups.size()));
        if (catalog.showingCache()) catalogStatus.append(" · " + getString(R.string.media_cached_content));
        List<String> failed = catalog.failures();
        if (!catalog.results.groups.isEmpty()) {
            catalogStatus.setVisibility(View.GONE);
            catalogFailures.setVisibility(View.GONE);
        } else {
            catalogStatus.setVisibility(View.VISIBLE);
            catalogFailures.setVisibility(View.VISIBLE);
        }
        catalogFailures.setText(failed.isEmpty() ? "" : getString(R.string.media_search_failures, android.text.TextUtils.join("、", failed)));
        filterButton.setText(selection.isEmpty() ? getString(R.string.cinema_filter)
                : getString(R.string.cinema_filter) + "  ·  " + android.text.TextUtils.join(" / ", selection.values()));
        List<MediaCatalog.Group> filtered = new ArrayList<>();
        Map<String, Movie> matching = new LinkedHashMap<>();
        for (MediaCatalog.Group group : catalog.results.groups.values()) {
            for (MediaCatalog.Reference source : group.sources) {
                if (!matches(source.movie)) continue;
                matching.put(group.key, source.movie);
                filtered.add(group);
                break;
            }
        }
        java.util.Set<String> visible = new java.util.HashSet<>();
        for (int i = 0; i < Math.min(displayLimit, filtered.size()); i++) visible.add(filtered.get(i).key);
        boolean removedFocus = false;
        java.util.Iterator<Map.Entry<String, LinearLayout>> cards = catalogCards.entrySet().iterator();
        while (cards.hasNext()) {
            Map.Entry<String, LinearLayout> entry = cards.next();
            if (!visible.contains(entry.getKey())) {
                removedFocus |= entry.getValue().hasFocus();
                posterUrls.remove((ImageView) entry.getValue().getChildAt(0));
                catalogGrid.removeView(entry.getValue()); cards.remove();
            }
        }
        int rendered = 0;
        for (MediaCatalog.Group group : filtered) {
            if (++rendered > displayLimit) break;
            LinearLayout card = catalogCards.get(group.key);
            Movie match = matching.get(group.key);
            String label = match.year;
            if (match.score > 0 && !match.remark.contains(String.valueOf(match.score)))
                label += "  ★ " + match.score;
            if (!match.remark.isEmpty()) label += "  " + match.remark;
            else if (group.sources.size() > 1) label += "  " + getString(R.string.media_source_count, group.sources.size());
            if (card == null) {
                card = movieCard(group.movie, group.poster(), label, () -> {
                    listing = () -> restoreCatalog(group.key); groupedDetail(group, -1);
                });
                catalogCards.put(group.key, card); catalogGrid.addView(card, cardLayout());
                int index = catalogCards.size() - 1;
                if (index < 5) categoryNavigation(card);
                if (index == 0 && selectedCategory == null) card.post(card::requestFocus);
            } else {
                ((TextView) card.getChildAt(2)).setText(label);
                ImageView poster = (ImageView) card.getChildAt(0);
                posterUrls.put(poster, group.poster());
            }
        }
        if (selectedCategory != null) {
            selectedCategory.setNextFocusDownId(firstRecent == null ? filterButton.getId() : firstRecent.getId());
            filterButton.setNextFocusUpId(firstRecent == null ? selectedCategory.getId() : firstRecent.getId());
            filterButton.setNextFocusDownId(catalogGrid.getChildCount() == 0 ? View.NO_ID : catalogGrid.getChildAt(0).getId());
            for (int i = 0; i < Math.min(5, catalogGrid.getChildCount()); i++) categoryNavigation(catalogGrid.getChildAt(i));
        }
        if (removedFocus && catalogGrid.getChildCount() > 0) catalogGrid.getChildAt(0).requestFocus();
        content.post(this::refreshPosters);
        catalogActions.removeAllViews();
        catalogEmpty.setVisibility(!catalog.loading() && filtered.isEmpty() ? View.VISIBLE : View.GONE);
        catalogEmpty.setText(getString(!selection.isEmpty() ? R.string.cinema_empty : catalog.total() == 0 ? R.string.media_no_enabled_sources : R.string.media_empty));
        if (!failed.isEmpty()) addButton(this, catalogActions, getString(R.string.media_retry_sources), () -> catalog.load(true));
        if (filtered.size() > displayLimit) {
            addButton(this,catalogActions,getString(R.string.media_load_more),()->{
                int first = catalogGrid.getChildCount();
                displayLimit += 60; updateCatalog();
                if (first < catalogGrid.getChildCount()) catalogGrid.getChildAt(first).requestFocus();
            });
        } else if (catalog.hasMore()) addButton(this, catalogActions, getString(R.string.media_load_more), () -> catalog.load(false));
    }
    private void groupedDetail(MediaCatalog.Group group, int index) {
        boolean automatic = index < 0;
        if (automatic) {
            index = 0;
            MediaSourceQuality quality = new MediaSourceQuality(this, engine);
            long best = Long.MAX_VALUE;
            if (quality.automatic()) for (int i = 0; i < group.sources.size(); i++) {
                MediaCatalog.Reference candidate = group.sources.get(i);
                if (candidate.site.type<0) continue;
                long score = quality.score(candidate.site, "");
                if (!candidate.movie.lines.isEmpty()) {
                    score = Long.MAX_VALUE;
                    for (Line line : candidate.movie.lines) score = Math.min(score, quality.score(candidate.site, line.name));
                }
                if (score < best) { best = score; index = i; }
            }
        }
        final int selected = index;
        MediaCatalog.Reference reference = group.sources.get(index);
        if (reference.movie.folder) { folder(reference.site, reference.movie, listing); return; }
        parent = listing; frame(getString(R.string.media_title));
        final List<MediaCatalog.Reference> choices = new ArrayList<>(group.sources);
        request(cancellation -> {
            try {
                Movie movie = engine.detail(reference.site, reference.movie.id, cancellation);
                if (!automatic || !movie.lines.isEmpty()) return new MediaCatalog.Reference(reference.site,movie);
            } catch (Exception failed) {
                if (!automatic) throw failed;
            }
            // A native endpoint may be blocked while another edition is playable.
            List<MediaCatalog.Reference> alternatives = new ArrayList<>(choices);
            alternatives.sort(java.util.Comparator.comparingInt(item -> item.site.type<0 ? 1 : 0));
            for (MediaCatalog.Reference alternative : alternatives) {
                cancellation.check();
                if (alternative == reference || (alternative.site.type<0 && !engine.server.available())) continue;
                try {
                    Movie movie = engine.detail(alternative.site,alternative.movie.id,cancellation);
                    if (!movie.lines.isEmpty()) return new MediaCatalog.Reference(alternative.site,movie);
                } catch (Exception unavailable) { cancellation.check(); }
            }
            throw new MediaEngine.Failure(R.string.media_empty_detail);
        }, resolved -> {
            int chosen=selected;
            for (int i=0;i<choices.size();i++) if (choices.get(i).site == resolved.site &&
                    choices.get(i).movie.id.equals(resolved.movie.id)) {chosen=i;break;}
            renderGroupedDetail(group,chosen,resolved.movie,0);
        },
                () -> {
                    detailGroup = group;
                    content.addView(button(this, getString(R.string.media_switch_source), () -> sourceChoices(group, selected)));
                    discoverSources(group);
                }, reference.site.type == 3 ? worker : foregroundNetwork);
    }
    private void folder(Site site, Movie folder, Runnable back) {
        parent = back; frame(folder.title);
        if (catalog != null && catalog.mode != MediaCatalog.Mode.SEARCH) categories(catalog.query);
        request(cancellation -> engine.category(site, folder.id, 1, cancellation),
                page -> renderFolder(site, folder, back, page.movies, page.page, page.pages));
    }
    private void renderFolder(Site site, Movie folder, Runnable back, List<Movie> movies, int page, int pages) {
        parent = back; frame(folder.title);
        listing = () -> renderFolder(site, folder, back, movies, page, pages);
        if (catalog != null && catalog.mode != MediaCatalog.Mode.SEARCH) categories(catalog.query);
        if (movies.isEmpty()) content.addView(text(this, getString(R.string.media_folder_empty), 18, getColor(R.color.ui_text_secondary)));
        MediaCatalog.Results entries = new MediaCatalog.Results();
        for (Movie movie : movies) entries.add(site, java.util.Collections.singletonList(movie));
        GridLayout grid = new GridLayout(this); grid.setColumnCount(5); content.addView(grid);
        Runnable restore = listing;
        for (MediaCatalog.Group entry : entries.groups.values()) {
            LinearLayout card = movieCard(entry.movie, entry.poster(), entry.movie.folder ? getString(R.string.media_folder) : site.name,
                    () -> { listing = restore; groupedDetail(entry, 0); });
            grid.addView(card, cardLayout());
            if (grid.getChildCount() <= 5) categoryNavigation(card);
            if (grid.getChildCount() == 1) {
                card.post(card::requestFocus);
                if (selectedCategory != null) selectedCategory.setNextFocusDownId(card.getId());
            }
        }
        if (page < pages) content.addView(button(this, getString(R.string.media_load_more), () -> {
            request(cancellation -> engine.category(site, folder.id, page + 1, cancellation), next -> {
                Map<String, Movie> accumulated = new LinkedHashMap<>();
                for (Movie movie : movies) accumulated.put(movie.id, movie);
                for (Movie movie : next.movies) accumulated.put(movie.id, movie);
                renderFolder(site, folder, back, new ArrayList<>(accumulated.values()), next.page, next.pages);
            });
        }));
    }
    private void renderGroupedDetail(MediaCatalog.Group group, int index, Movie movie, int line) {
        MediaCatalog.Reference reference = group.sources.get(index);
        detailGroup = group;
        renderDetail(reference.site, movie, line, selectedLine -> renderGroupedDetail(group, index, movie, selectedLine));
        if (detailLookup == null) discoverSources(group);
    }
    private void sourceChoices(MediaCatalog.Group group, int index) {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_content_sources), null);
        for (int i = 0; i < group.sources.size(); i++) {
            final int source = i;
            panel.choice(group.sources.get(i).site.name, i == index, () -> { panel.dismiss(); groupedDetail(group, source); });
        }
        panel.action(getString(R.string.cancel), panel::dismiss); panel.show();
    }
    private void discoverSources(MediaCatalog.Group group) {
        if (engine.server.unlocked()) return;
        boolean missing = false;
        for (Site site : engine.enabledSites()) {
            if (!site.searchable) continue;
            boolean known = false;
            for (MediaCatalog.Reference reference : group.sources) if (reference.site.key.equals(site.key)) known = true;
            if (!known) missing = true;
        }
        if (!missing) return;
        int ticket = generation;
        detailLookup = new MediaCatalog(engine, worker, library, MediaCatalog.Mode.SEARCH, group.movie.title, () -> {
            if (isDestroyed() || generation != ticket || detailGroup != group || detailLookup == null) return;
            MediaCatalog.Group match = detailLookup.results.groups.get(group.key);
            if (match == null) return;
            for (MediaCatalog.Reference reference : match.sources) group.add(reference.site, reference.movie);
        });
        detailLookup.load(false);
    }
    private void renderDetail(Site site, Movie movie, int selectedLine, java.util.function.IntConsumer changeLine) {
        detailRefresh = () -> renderDetail(site, movie, selectedLine, changeLine);
        content.removeAllViews();
        posterUrls.clear(); visiblePosters.clear();
        LinearLayout hero = row(this); hero.setGravity(android.view.Gravity.TOP); content.addView(hero);
        ImageView poster = new ImageView(this); poster.setScaleType(ImageView.ScaleType.CENTER_CROP);
        poster.setBackground(shape(getColor(R.color.ui_surface), dp(this, 12))); poster.setClipToOutline(true);
        poster.setContentDescription(movie.title);
        LinearLayout.LayoutParams posterSize = new LinearLayout.LayoutParams(dp(this, 144), dp(this, 216));
        posterSize.rightMargin = dp(this, 28); hero.addView(poster, posterSize); posterUrls.put(poster, movie.poster);
        LinearLayout information = new LinearLayout(this); information.setOrientation(LinearLayout.VERTICAL);
        hero.addView(information, new LinearLayout.LayoutParams(0, -2, 1));
        TextView title = text(this, movie.title, 30, getColor(R.color.ui_text_primary));
        title.setMaxLines(2); title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setTypeface(null, android.graphics.Typeface.BOLD); information.addView(title);
        TextView metadata = text(this, (movie.year + "  " + movie.type + "  " + movie.remark).trim(), 14, getColor(R.color.ui_text_secondary));
        metadata.setPadding(0, dp(this, 8), 0, 0); information.addView(metadata);
        TextView description = text(this, Html.fromHtml(movie.summary, Html.FROM_HTML_MODE_LEGACY).toString(), 15, getColor(R.color.ui_text_secondary));
        description.setMaxLines(3); description.setEllipsize(android.text.TextUtils.TruncateAt.END);
        description.setLineSpacing(dp(this, 4), 1); description.setPadding(0, dp(this, 14), 0, dp(this, 18));
        information.addView(description);
        if (movie.lines.isEmpty()) {
            information.addView(text(this, getString(R.string.media_no_episodes), 18, getColor(R.color.ui_text_primary)));
            if (detailGroup != null) information.addView(button(this, getString(R.string.media_switch_source), () -> detailOptions(site, movie, selectedLine, changeLine)));
            content.post(this::refreshPosters); return;
        }
        Line line = movie.lines.get(selectedLine);
        int rememberedEpisode = 0;
        JSONObject remembered = null;
        JSONArray history = engine.history();
        for (int i = 0; i < history.length(); i++) {
            JSONObject item = history.optJSONObject(i);
            if (item == null) continue;
            boolean sameSource = site.key.equals(item.optString("site")) && movie.id.equals(item.optString("id"));
            if (sameSource) {
                int index = item.optInt("episode");
                if (selectedLine != item.optInt("line") || index < 0 || index >= line.episodes.size()) continue;
                rememberedEpisode = index; remembered = item; break;
            }
            if (detailGroup == null) continue;
            for (MediaCatalog.Reference reference : detailGroup.sources) {
                if (reference.site.key.equals(item.optString("site")) && reference.movie.id.equals(item.optString("id"))) {
                    remembered = item; break;
                }
            }
            if (remembered != null) break;
        }
        final int selectedEpisode = rememberedEpisode;
        final JSONObject resume = remembered;
        final long savedPosition = resume == null ? 0 : resume.optLong("position");
        GridLayout episodes = new GridLayout(this); episodes.setColumnCount(6);
        LinearLayout actions = row(this); information.addView(actions);
        String playLabel = savedPosition > 0 ? getString(R.string.media_resume_at, time(savedPosition)) : getString(R.string.media_start_playback);
        Button start = button(this, playLabel, () -> {
            if (savedPosition > 0) play(resume.optString("site"), resume.optString("id"), movie.title,
                    resume.optInt("line"), resume.optInt("episode"), savedPosition, null);
            else play(site.key, movie.id, movie.title, selectedLine, selectedEpisode, 0, null);
        });
        start.setId(View.generateViewId());
        LinearLayout.LayoutParams startSize = new LinearLayout.LayoutParams(-2, dp(this, 46)); startSize.rightMargin = dp(this, 12);
        actions.addView(start, startSize);
        if (line.episodes.size() > 1) addButton(this, actions, getString(R.string.media_episodes), () -> episodes.getChildAt(selectedEpisode).requestFocus());
        addButton(this, actions, getString(R.string.media_play_options), () -> detailOptions(site, movie, selectedLine, changeLine));
        if (line.episodes.size() > 1) {
            TextView episodeHeading = text(this, getString(R.string.media_episode_count, line.episodes.size()), 18, getColor(R.color.ui_text_primary));
            episodeHeading.setPadding(0, dp(this, 28), 0, dp(this, 14)); content.addView(episodeHeading);
        }
        for (int i = 0; i < line.episodes.size(); i++) {
            final int index = i;
            GridLayout.LayoutParams params = new GridLayout.LayoutParams();
            params.width = (getResources().getDisplayMetrics().widthPixels - dp(this, 148)) / 6; params.height = dp(this, 46);
            params.setMargins(0, 0, i % 6 == 5 ? 0 : dp(this, 12), dp(this, 14));
            Button episode = button(this, line.episodes.get(i).name, () -> play(site.key, movie.id, movie.title, selectedLine, index, 0, null));
            episode.setId(View.generateViewId()); episode.setSingleLine(true); episode.setEllipsize(android.text.TextUtils.TruncateAt.END);
            episode.setSelected(savedPosition > 0 && site.key.equals(resume.optString("site")) && i == selectedEpisode);
            if (i < 6) episode.setNextFocusUpId(start.getId());
            episodes.addView(episode, params);
        }
        if (line.episodes.size() > 1) { content.addView(episodes); start.setNextFocusDownId(episodes.getChildAt(selectedEpisode).getId()); }
        start.post(start::requestFocus); content.post(this::refreshPosters);
    }
    private void detailOptions(Site site, Movie movie, int selectedLine, java.util.function.IntConsumer changeLine) {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_play_options), null);
        String remote = engine.server.id(site,movie.id);
        if (engine.server.available() && !remote.isEmpty()) {
            boolean remove = engine.server.favorite(remote);
            panel.choice(getString(remove?R.string.server_remove:R.string.server_add),false,()->{
                foregroundNetwork.execute(()->{
                    try { engine.server.favorite(site,remote,!remove); main.post(panel::dismiss); }
                    catch (Exception error) { main.post(()->panel.error(getString(R.string.server_error))); }
                });
            });
        }
        if (detailGroup != null) {
            MediaCatalog.Group group = detailGroup; int current = 0;
            for (int i = 0; i < group.sources.size(); i++) if (group.sources.get(i).site.key.equals(site.key)) current = i;
            final int selectedSource = current;
            panel.choice(getString(R.string.media_current_source, site.name), false, () -> { panel.dismiss(); sourceChoices(group, selectedSource); });
        }
        if (movie.lines.size() > 1) for (int i = 0; i < movie.lines.size(); i++) {
            final int selected = i;
            panel.choice(getString(R.string.media_line_number, i + 1), i == selectedLine, () -> { panel.dismiss(); changeLine.accept(selected); });
        }
        if (detailGroup == null && movie.lines.size() <= 1) panel.content(text(this, site.name, 17, getColor(R.color.ui_text_secondary)));
        panel.action(getString(R.string.cancel), panel::dismiss); panel.show();
    }
    private LinearLayout recentCard(JSONObject item, String key) {
        JSONObject wire = new JSONObject();
        try {
            wire.put("vod_id", item.optString("id")).put("vod_name", item.optString("title"))
                    .put("vod_pic", item.optString("poster"));
        } catch (org.json.JSONException error) { throw new IllegalStateException(error); }
        Movie movie = new Movie(wire);
        String episode = item.optString("episodeName");
        if (episode.isEmpty()) episode = getString(R.string.media_recent_episode, item.optInt("episode") + 1);
        String progress = time(item.optLong("position"));
        if (item.optLong("duration") > 0) progress += " / " + time(item.optLong("duration"));
        LinearLayout card = movieCard(movie, movie.poster, episode + " · " + progress, () -> {
            recentFocus = key;
            play(item.optString("site"), item.optString("id"), movie.title,
                    item.optInt("line"), item.optInt("episode"), item.optLong("position"), item.optJSONArray("sources"));
        });
        long duration = item.optLong("duration");
        if (duration > 0) {
            android.widget.ProgressBar bar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
            bar.setMax(1000); bar.setProgress((int) Math.min(1000, item.optLong("position") * 1000L / duration));
            bar.setProgressTintList(android.content.res.ColorStateList.valueOf(CINEMA_ACCENT));
            bar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(getColor(R.color.ui_selected)));
            card.addView(bar, 1, new LinearLayout.LayoutParams(-1, dp(this, 3)));
        }
        card.setContentDescription(getString(R.string.media_recent_play, movie.title, episode, time(item.optLong("position"))));
        card.setOnLongClickListener(view -> { recentOptions(item); return true; });
        return card;
    }
    private void overlayProgress(LinearLayout card) {
        android.widget.FrameLayout art = new android.widget.FrameLayout(this);
        art.setBackground(shape(Color.BLACK, dp(this, 12)));
        art.setClipToOutline(true);
        View poster = card.getChildAt(0);
        View progress = card.getChildCount() == 4 ? card.getChildAt(1) : null;
        TextView title = (TextView) card.getChildAt(card.getChildCount() - 2);
        TextView subtitle = (TextView) card.getChildAt(card.getChildCount() - 1);
        card.removeAllViews();
        art.addView(poster, new android.widget.FrameLayout.LayoutParams(-1, -1));
        LinearLayout labels = new LinearLayout(this);
        labels.setOrientation(LinearLayout.VERTICAL);
        labels.setPadding(dp(this, 10), dp(this, 18), dp(this, 10), dp(this, 8));
        labels.setBackground(new android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0, 0xe6000000}));
        title.setTextColor(Color.WHITE);
        subtitle.setTextColor(0xffeeeeee);
        for (TextView line : new TextView[]{title, subtitle}) {
            line.setPadding(0, 0, 0, 0);
            labels.addView(line, new LinearLayout.LayoutParams(-1, -2));
        }
        art.addView(labels, new android.widget.FrameLayout.LayoutParams(-1, -2, android.view.Gravity.BOTTOM));
        if (progress != null) art.addView(progress, new android.widget.FrameLayout.LayoutParams(-1, dp(this, 4), android.view.Gravity.BOTTOM));
        card.addView(art, new LinearLayout.LayoutParams(-1, dp(this, 110)));
    }
    private void continueWatching() {
        JSONArray items = engine.history();
        if (items.length() == 0) return;
        content.addView(text(this, getString(R.string.cinema_continue), 19, getColor(R.color.ui_text_primary)));
        LinearLayout rail = row(this);
        HorizontalScrollView scroll = categoryScroll(rail);
        scroll.setOnScrollChangeListener((v,x,y,ox,oy) -> refreshPosters());
        content.addView(scroll);
        for (int i = 0; i < Math.min(10, items.length()); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            LinearLayout card = recentCard(item, item.optString("site") + ":" + item.optString("id"));
            overlayProgress(card);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    (getResources().getDisplayMetrics().widthPixels - dp(this, 88)) / 4 - dp(this, 14), -2);
            params.setMargins(0, dp(this, 6), dp(this, 14), dp(this, 10));
            rail.addView(card, params);
            if (firstRecent == null) firstRecent = card;
            if (selectedTopCategory != null) card.setNextFocusUpId(selectedTopCategory.getId());
        }
    }
    private void history() {
        cancelCatalog(); parent = engine.sites().isEmpty() && !engine.server.paired() ? null : () -> showLibrary(""); frame(getString(R.string.media_title)); recentVisible = true;
        listing = this::history; categories(RECENT);
        JSONArray items = engine.history();
        if (items.length() == 0) {
            message(getString(R.string.media_no_history));
            Button browse = button(this, getString(engine.sites().isEmpty() ? R.string.media_add_source : R.string.media_browse_movies),
                    () -> { if (engine.sites().isEmpty()) sourceDialog(); else showLibrary(MediaCategories.IDS[0]); });
            content.addView(browse); browse.requestFocus(); return;
        }
        GridLayout grid = new GridLayout(this); grid.setColumnCount(5); content.addView(grid);
        View focus = null;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i); if (item == null) continue;
            String key = item.optString("site") + ":" + item.optString("id");
            LinearLayout card = recentCard(item, key);
            card.setOnKeyListener((view, code, event) -> {
                if (code == android.view.KeyEvent.KEYCODE_MENU) {
                    if (event.getAction() == android.view.KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) recentOptions(item);
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_DPAD_UP && grid.indexOfChild(view) < 5) {
                    if (event.getAction() == android.view.KeyEvent.ACTION_DOWN) selectedTopCategory.requestFocus();
                    return true;
                }
                return false;
            });
            grid.addView(card, cardLayout());
            if (focus == null || key.equals(recentFocus)) focus = card;
        }
        if (grid.getChildCount() > 0) selectedTopCategory.setNextFocusDownId(grid.getChildAt(0).getId());
        if (focus != null) { View target = focus; target.post(target::requestFocus); }
        content.post(this::refreshPosters);
    }
    private void recentOptions(JSONObject item) {
        MediaPanel panel = new MediaPanel(this, item.optString("title"), null);
        panel.choice(getString(R.string.media_open_details), false, () -> {
            panel.dismiss();
            parent = this::history; frame(getString(R.string.media_title));
            request(cancellation -> engine.detail(engine.site(item.optString("site")), item.optString("id"), cancellation),
                    movie -> renderDetailFromHistory(item, movie),
                    () -> content.addView(button(this, getString(R.string.media_search_other_sources),
                            () -> startSearch(item.optString("title")))), worker);
        });
        panel.choice(getString(R.string.media_remove_recent), false, () -> {
            panel.dismiss(); engine.forgetHistory(item.optString("site"), item.optString("id")); history();
        });
        panel.show();
    }
    private void renderDetailFromHistory(JSONObject item, Movie movie) {
        try {
            Site site = engine.site(item.optString("site"));
            MediaCatalog.Group group = new MediaCatalog.Group(MediaCatalog.Results.identity(site, movie), movie);
            group.add(site, movie);
            int line = item.optInt("line");
            int selected = line >= 0 && line < movie.lines.size() ? line : 0;
            renderGroupedDetail(group, 0, movie, selected);
        } catch (Exception error) { message(engine.error(error)); }
    }
    private void play(String site, String id, String title, int line, int episode, long position, JSONArray savedSources) {
        JSONArray references = new JSONArray();
        if (savedSources != null) {
            for (int i = 0; i < savedSources.length(); i++) {
                JSONObject reference = savedSources.optJSONObject(i);
                if (reference != null && !reference.optString("site").isEmpty() && !reference.optString("id").isEmpty())
                    references.put(reference);
            }
        } else if (detailGroup != null) {
            for (MediaCatalog.Reference reference : detailGroup.sources) {
                try { references.put(new JSONObject().put("site", reference.site.key).put("id", reference.movie.id)); }
                catch (org.json.JSONException error) { throw new IllegalStateException(error); }
            }
        }
        if (detailLookup != null) detailLookup.cancel();
        detailLookup = null;
        enteringPlayer = true;
        startActivityForResult(new Intent(this, MediaPlayerActivity.class).putExtra("site", site).putExtra("id", id)
                .putExtra(MediaPlayerActivity.SEARCH_TITLE, title).putExtra("line", line).putExtra("episode", episode)
                .putExtra("position", position).putExtra("sources", references.toString()), PLAYBACK_REQUEST);
    }
    @Override public void onBackPressed() {
        generation++; if (parent == null) super.onBackPressed(); else parent.run();
    }
    @Override protected void onDestroy() {
        if (phoneDialog != null) phoneDialog.dismiss();
        if (isFinishing()) engine.server.lock();
        sourceUpdateCancellation.cancel(); sourceUpdates.shutdownNow();
        generation++; cancelRequest(); cancelDetailLookup(); cancelCatalog(); worker.shutdownNow(); foregroundNetwork.shutdownNow(); main.removeCallbacksAndMessages(null); super.onDestroy();
    }
    @Override protected void onStop() {
        if (!enteringPlayer && engine.server.unlocked()) {
            engine.server.lock();
            MediaImages.cancelPending();
            relock=true;
        }
        main.removeCallbacks(refreshServer);
        if (phoneDialog != null) phoneDialog.dismiss();
        if (catalog != null) catalog.cancel();
        if (detailLookup != null) detailLookup.cancel();
        super.onStop();
    }
}
