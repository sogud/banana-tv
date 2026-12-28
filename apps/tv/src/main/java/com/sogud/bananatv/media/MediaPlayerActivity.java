package com.sogud.bananatv.media;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.OptIn;
import androidx.media3.common.MediaItem;
import androidx.media3.common.C;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.DefaultTrackNameProvider;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import com.sogud.bananatv.R;
import com.sogud.bananatv.AppTheme;
import com.sogud.bananatv.source.SourceHttp;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import static com.sogud.bananatv.media.MediaModels.*;
import static com.sogud.bananatv.media.MediaViews.*;

@OptIn(markerClass = UnstableApi.class)
public final class MediaPlayerActivity extends Activity {
    public static final String REQUEST_HOME = "com.sogud.bananatv.PLAYBACK_HOME";
    static final String SEARCH_TITLE = "media_search_title";
    private MediaPanel exitPanel;
    private FrameLayout root, channelPanel;
    private android.widget.ImageView transitionPicture;
    private boolean copyingPicture;
    private int transitionTicket;
    private JSONObject waitingStream;
    private Runnable afterPictureCopy;
    private boolean exitToHome, homeReceiverRegistered, liveChecksStarted, autoLive;
    private MediaEngine.Cancellation vodRequest;
    private java.util.concurrent.Future<?> playbackTask;
    private final ExecutorService liveChecks = Executors.newFixedThreadPool(2);
    private SourceHttp.Scope livePrechecks;
    private final java.util.Set<Integer> failedLiveLines = new java.util.HashSet<>();
    private final java.util.List<LiveTv.Channel> offeredChannels = new java.util.ArrayList<>();
    private androidx.recyclerview.widget.RecyclerView.Adapter<ChannelHolder> channelAdapter;
    private TextView channelEmpty;
    private LinearLayout channelGroups;
    private android.widget.Button selectedChannelGroup;
    private androidx.recyclerview.widget.RecyclerView channelList;
    private final android.content.BroadcastReceiver homeReceiver = new android.content.BroadcastReceiver() {
        @Override public void onReceive(android.content.Context context, android.content.Intent intent) {
            if (active && REQUEST_HOME.equals(intent.getAction())) {
                setResultCode(RESULT_OK); confirmExit(true);
            }
        }
    };
    private int appliedTheme;
    @Override protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(AppTheme.wrap(base));
    }

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaEngine engine;
    private PlayerView video;
    private TextView status;
    private TextView provider;
    private TextView feedback;
    private android.widget.Button episodeAction;
    private boolean loading;
    private MediaPanel settingsPanel;
    private float playbackSpeed;
    private int pictureSize;
    private final Runnable hideFeedback = () -> feedback.setVisibility(android.view.View.GONE);
    private ExoPlayer player;
    private Site site;
    private Movie movie;
    private String siteKey, movieId;
    private int line, episode, generation;
    private long position;
    private boolean active, changingPlayback;
    private MediaPanel linePanel;
    private MediaPanel episodePanel;
    private MediaPanel recoveryPanel;
    private MediaSourceQuality quality;
    private final java.util.Set<String> failedCandidates = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private boolean selectFastest;
    private boolean recovering;
    private long playbackStarted, bufferingStarted;
    private boolean frameRecorded, seeking;
    private boolean live;
    private LiveTv liveStore;
    private LiveTv.Catalog liveCatalog;
    private LiveTv.Channel liveChannel;
    private String liveChannelId;
    private int liveLine = -1;
    private String liveFailure = "";
    private boolean liveWindowRetried;
    private boolean liveWindowFailure;
    private SourceHttp.Scope liveRequest;
    private MediaPanel liveCheckPanel;
    private JSONObject pendingRelay;
    private int bufferTimeout = 15000;
    private final Runnable stalled = () -> {
        if (live) liveFailure = getString(R.string.live_timeout);
        playbackFailed();
    };
    private final Runnable save = new Runnable() {
        @Override public void run() { remember(); if (active) main.postDelayed(this, 5000); }
    };
    @Override public void onCreate(Bundle state) {
        appliedTheme = AppTheme.apply(this);
        super.onCreate(state);
        // Keep letterboxing and the window behind the video independent of the browsing theme.
        getWindow().setBackgroundDrawableResource(android.R.color.black);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        siteKey = getIntent().getStringExtra("site"); movieId = getIntent().getStringExtra("id");
        line = state == null ? getIntent().getIntExtra("line", 0) : state.getInt("line");
        episode = state == null ? getIntent().getIntExtra("episode", 0) : state.getInt("episode");
        position = state == null ? getIntent().getLongExtra("position", 0) : state.getLong("position");
        engine = MediaEngine.get(this); quality = new MediaSourceQuality(this, engine);
        live = getIntent().hasExtra("live_channel");
        autoLive = getIntent().getBooleanExtra("live_auto", false);
        if (live) {
            liveStore = new LiveTv(this);
            liveChannelId = state == null ? getIntent().getStringExtra("live_channel") : state.getString("live_channel");
            liveLine = state == null ? -1 : state.getInt("live_line", -1);
        }
        playbackSpeed = live ? 1f : getPreferences(MODE_PRIVATE).getFloat("speed", 1f);
        pictureSize = getPreferences(MODE_PRIVATE).getInt("picture_size", AspectRatioFrameLayout.RESIZE_MODE_FIT);
        try {
            org.json.JSONArray references = new org.json.JSONArray(getIntent().getStringExtra("sources") == null ? "[]" : getIntent().getStringExtra("sources"));
            org.json.JSONArray ordered = new org.json.JSONArray().put(new JSONObject().put("site", siteKey).put("id", movieId));
            for (int i = 0; i < references.length(); i++) if (!references.getJSONObject(i).optString("site").equals(siteKey))
                ordered.put(references.getJSONObject(i));
            getIntent().putExtra("sources", ordered.toString());
        } catch (org.json.JSONException error) { getIntent().putExtra("sources", "[]"); }
        if (state != null) { siteKey = state.getString("site", siteKey); movieId = state.getString("id", movieId); }
        selectFastest = !live && state == null && position == 0 && quality.automatic();
        root = new FrameLayout(this); root.setBackgroundColor(android.graphics.Color.BLACK);
        video = (PlayerView) getLayoutInflater().inflate(R.layout.media_player, root, false); video.setKeepContentOnPlayerReset(true);
        video.setShutterBackgroundColor(android.graphics.Color.TRANSPARENT); video.setKeepScreenOn(true); video.setControllerAutoShow(false); video.setControllerAnimationEnabled(false);
        root.addView(video, new FrameLayout.LayoutParams(-1, -1));
        transitionPicture = new android.widget.ImageView(this);
        transitionPicture.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        transitionPicture.setBackgroundColor(android.graphics.Color.BLACK);
        transitionPicture.setVisibility(android.view.View.GONE);
        transitionPicture.setImportantForAccessibility(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        root.addView(transitionPicture, new FrameLayout.LayoutParams(-1, -1));
        video.setResizeMode(pictureSize); video.setControllerShowTimeoutMs(5000);
        status = video.findViewById(R.id.player_title); provider = video.findViewById(R.id.player_provider);
        LinearLayout actions = video.findViewById(R.id.player_actions);
        if (live) playerAction(actions, getString(R.string.live_channels), this::chooseChannel);
        else {
            episodeAction = playerAction(actions, getString(R.string.media_episodes), this::chooseEpisode);
            playerAction(actions, getString(R.string.media_content_sources), () -> chooseSource(false));
        }
        playerAction(actions, getString(R.string.media_more_options), this::playbackSettings);
        androidx.media3.ui.DefaultTimeBar timeBar = video.findViewById(androidx.media3.ui.R.id.exo_progress);
        timeBar.setKeyTimeIncrement(10000);
        if (live) {
            timeBar.setVisibility(android.view.View.GONE);
            video.findViewById(androidx.media3.ui.R.id.exo_position).setVisibility(android.view.View.GONE);
            video.findViewById(androidx.media3.ui.R.id.exo_duration).setVisibility(android.view.View.GONE);
            video.setShowRewindButton(false); video.setShowFastForwardButton(false);
        }
        // Keep the copied frame outside PlayerView's surface resets, below its controls.
        android.view.View controls = video.findViewById(androidx.media3.ui.R.id.exo_controller);
        ((android.view.ViewGroup) controls.getParent()).removeView(controls);
        root.addView(controls, new FrameLayout.LayoutParams(-1, -1));
        feedback = text(this, "", 17, android.graphics.Color.WHITE);
        feedback.setPadding(dp(this, 20), dp(this, 10), dp(this, 20), dp(this, 10));
        feedback.setBackground(shape(0xD9181B22, dp(this, 14))); feedback.setVisibility(android.view.View.GONE);
        FrameLayout.LayoutParams feedbackPosition = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        feedbackPosition.bottomMargin = dp(this, 192); root.addView(feedback, feedbackPosition);
        video.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) visibility -> {
            if (visibility == android.view.View.VISIBLE && !loading) feedback.setVisibility(android.view.View.GONE);
        });
        setContentView(root); video.hideController(); video.requestFocus();
    }
    private android.widget.Button playerAction(LinearLayout actions, String label, Runnable action) {
        android.widget.Button control = button(this, label, action);
        control.setBackgroundResource(R.drawable.player_control_focus);
        control.setTextColor(getColorStateList(R.color.player_control_text));
        control.setMinHeight(dp(this, 40)); control.setTextSize(14);
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-2, dp(this, 40)); size.leftMargin = dp(this, 8);
        actions.addView(control, size); return control;
    }
    @Override protected void onStart() {
        super.onStart();
        if (AppTheme.changed(this, appliedTheme)) { recreate(); return; }
        active = true; MediaEngine.foreground(this);
        android.content.IntentFilter filter = new android.content.IntentFilter(REQUEST_HOME);
        if (android.os.Build.VERSION.SDK_INT >= 33) registerReceiver(homeReceiver, filter, android.content.Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(homeReceiver, filter);
        homeReceiverRegistered = true;
        load(); main.postDelayed(save, 5000);
    }
    private void load() {
        pendingRelay = null;
        if (live) { loadLive(); return; }
        if (vodRequest != null) vodRequest.cancel();
        if (playbackTask != null) playbackTask.cancel(true);
        vodRequest = new MediaEngine.Cancellation();
        MediaEngine.Cancellation request = vodRequest;
        final int ticket = ++generation;
        final String requestedSite = siteKey, requestedMovie = movieId;
        final int requestedLine = line, requestedEpisode = episode;
        final boolean automatic = selectFastest; selectFastest = false;
        recovering = false;
        status.setText(automatic ? R.string.media_checking_sources : R.string.media_loading);
        showLoading(getString(automatic ? R.string.media_checking_sources : R.string.media_loading));
        playbackTask = worker.submit(() -> {
            try {
                engine.load();
                Site owner = engine.site(requestedSite);
                Movie item = engine.playbackDetail(owner, requestedMovie, request);
                if (requestedLine < 0 || requestedLine >= item.lines.size() || requestedEpisode < 0 || requestedEpisode >= item.lines.get(requestedLine).episodes.size())
                    throw new MediaEngine.Failure(R.string.media_unplayable);
                main.post(() -> { if (active && ticket == generation) { site = owner; movie = item; } });
                // Start with local choices; only fetch other details when none can play.
                java.util.List<MediaPlaybackSources.Candidate> choices = MediaPlaybackSources.candidates(engine, owner, item,
                        requestedLine, requestedEpisode, "[]", request);
                if (automatic) choices.sort(java.util.Comparator.comparingLong(candidate -> quality.score(candidate.site, candidate.movie.lines.get(candidate.line).name)));
                long deadline = android.os.SystemClock.elapsedRealtime() + 12000;
                java.util.List<MediaPlaybackSources.Candidate> uncertain = new java.util.ArrayList<>();
                java.util.Set<String> attempted = new java.util.HashSet<>();
                if (automatic) attempted.addAll(failedCandidates);
                MediaPlaybackSources.Candidate chosen = playable(choices, automatic, request, deadline, uncertain, attempted);
                if (chosen == null && automatic) {
                    org.json.JSONArray references = new org.json.JSONArray(getIntent().getStringExtra("sources"));
                    String identity = MediaCatalog.Results.identity(owner, item);
                    for (int i = 0; i < references.length() && chosen == null; i++) {
                        request.check();
                        JSONObject reference = references.getJSONObject(i);
                        if (reference.optString("site").equals(owner.key)) continue;
                        long remaining = deadline - android.os.SystemClock.elapsedRealtime();
                        if (remaining <= 0) break;
                        try {
                            Site other = engine.site(reference.getString("site"));
                            if (!engine.enabled(other)) continue;
                            Movie detail = engine.playbackDetail(other, reference.getString("id"), request, remaining);
                            if (!MediaCatalog.Results.identity(other, detail).equals(identity)) continue;
                            java.util.List<MediaPlaybackSources.Candidate> alternatives = new java.util.ArrayList<>();
                            boolean film = MediaCategories.kind(item.type).equals("movie");
                            for (int j = 0; j < detail.lines.size(); j++) {
                                int match = MediaPlaybackSources.matchEpisode(item.lines.get(requestedLine), requestedEpisode, detail.lines.get(j), film);
                                if (match >= 0) alternatives.add(new MediaPlaybackSources.Candidate(other, detail, j, match));
                            }
                            alternatives.sort(java.util.Comparator.comparingLong(candidate -> quality.score(candidate.site, candidate.movie.lines.get(candidate.line).name)));
                            chosen = playable(alternatives, true, request, deadline, uncertain, attempted);
                        } catch (Exception | LinkageError error) { request.check(); }
                    }
                }
                if (chosen == null && !uncertain.isEmpty()) chosen = uncertain.get(0);
                if (chosen == null) throw new MediaEngine.Failure(R.string.media_unplayable);
                MediaPlaybackSources.Candidate selected = chosen;
                main.post(() -> { if (active && ticket == generation) { adopt(selected); start(selected.stream); } });
            } catch (Exception | LinkageError error) {
                main.post(() -> { if (active && ticket == generation) { status.setText(engine.error(error)); video.showController(); playbackFailed(); } });
            }
        });
    }
    private MediaPlaybackSources.Candidate playable(java.util.List<MediaPlaybackSources.Candidate> choices,
            boolean automatic, MediaEngine.Cancellation request, long deadline, java.util.List<MediaPlaybackSources.Candidate> uncertain,
            java.util.Set<String> attempted) throws Exception {
        for (MediaPlaybackSources.Candidate candidate : choices) {
            request.check();
            if (!attempted.add(candidate.identity())) continue;
            long remaining = deadline - android.os.SystemClock.elapsedRealtime();
            if (remaining <= 0) break;
            try {
                candidate.stream = engine.resolve(candidate.site, candidate.movie, candidate.line, candidate.episode, request, Math.min(5000, remaining));
                // A server route already has a fallback. Let the actual decoder test it once.
                if (automatic && !candidate.stream.has("relay")) quality.probe(candidate.site, candidate.movie.lines.get(candidate.line).name, candidate.stream,
                        Math.max(1, deadline - android.os.SystemClock.elapsedRealtime()), request);
                return candidate;
            } catch (Exception | LinkageError error) {
                request.check();
                if (candidate.stream != null && error instanceof java.io.InterruptedIOException) uncertain.add(candidate);
                else {
                    failedCandidates.add(candidate.identity());
                    quality.observation(candidate.site, candidate.movie.lines.get(candidate.line).name, "failed", System.currentTimeMillis());
                }
                if (!automatic) throw error;
            }
        }
        return null;
    }
    private void loadLive() {
        waitingStream = null;
        if (liveRequest != null) liveRequest.cancel();
        if (playbackTask != null) playbackTask.cancel(true);
        liveRequest = new SourceHttp.Scope(); final SourceHttp.Scope request = liveRequest;
        final int ticket = ++generation;
        final String channelId = liveChannelId;
        final int requestedLine = liveLine;
        java.util.Set<Integer> excluded = new java.util.HashSet<>(failedLiveLines);
        if (player == null) status.setText(R.string.live_discovering);
        showLoading(getString(liveChannel == null ? R.string.live_discovering : R.string.live_switching, liveChannel == null ? "" : liveChannel.name));
        playbackTask = worker.submit(() -> {
            try {
                LiveTv.Catalog catalog = liveStore.load(); LiveTv.Channel channel = catalog.channel(channelId);
                if (channel == null) throw new java.io.IOException();
                main.post(() -> { if (active && ticket == generation) { liveCatalog = catalog; liveChannel = channel; } });
                int selected = liveStore.playable(channel, requestedLine, excluded, request);
                JSONObject source = liveStore.resolve(channel.streams.get(selected), request); request.check();
                main.post(() -> {
                    if (!active || ticket != generation) return;
                    liveCatalog = catalog; liveChannel = channel; liveLine = selected; position = 0; start(source);
                });
            } catch (Exception error) {
                main.post(() -> { if (active && ticket == generation) {
                    if (autoLive && liveCatalog != null) {
                        for (LiveTv.Channel other : liveStore.channels(liveCatalog, true)) {
                            if (!other.id.equals(liveChannelId) && liveStore.available(other)) {
                                autoLive = false; changeChannel(other); return;
                            }
                        }
                    }
                    clearLoading(); status.setText(R.string.live_channel_unavailable); video.showController();
                    liveFailure = liveStore.failure(error); unavailableChannel();
                } });
            }
        });
    }
    private void precheckLiveChannels() {
        if (!active || changingPlayback || !frameRecorded || liveChecksStarted || liveCatalog == null) return;
        liveChecksStarted = true; livePrechecks = new SourceHttp.Scope();
        SourceHttp.Scope scope = livePrechecks;
        java.util.List<LiveTv.Channel> group = liveStore.channels(liveCatalog, true);
        java.util.List<LiveTv.Channel> nearby = new java.util.ArrayList<>();
        int current = Math.max(0, group.indexOf(liveChannel));
        for (int distance = 1; distance <= 2 && distance < group.size(); distance++) {
            nearby.add(group.get((current + distance) % group.size()));
            LiveTv.Channel previous = group.get((current - distance + group.size()) % group.size());
            if (!nearby.contains(previous)) nearby.add(previous);
        }
        for (LiveTv.Channel channel : nearby) {
            if (!liveStore.inScope(channel) || liveStore.available(channel) || !liveStore.needsCheck(channel) || channel.id.equals(liveChannelId)) continue;
            liveChecks.execute(() -> {
                try {
                    scope.check();
                    if (liveStore.check(channel, scope)) main.post(this::refreshChannels);
                } catch (Exception ignored) { /* Cancelled checks leave unknown channels selectable. */ }
            });
        }
    }
    private void refreshChannels() {
        if (channelPanel == null || liveCatalog == null) return;
        offeredChannels.clear();
        offeredChannels.addAll(liveStore.channels(liveCatalog, true));
        if (channelEmpty != null) {
            channelEmpty.setText(liveStore.group().equals("favorites") ? R.string.live_empty_favorites : R.string.live_no_available);
            channelEmpty.setVisibility(offeredChannels.isEmpty() ? android.view.View.VISIBLE : android.view.View.GONE);
        }
        if (channelAdapter != null) channelAdapter.notifyDataSetChanged();
    }
    private void chooseChannel() {
        autoLive = false;
        if (channelPanel != null || liveCatalog == null) return;
        FrameLayout overlay = new FrameLayout(this); channelPanel = overlay;
        overlay.setBackgroundColor(0x47000000); overlay.setOnClickListener(view -> dismissChannels());
        LinearLayout panel = new LinearLayout(this); panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(this, 28), dp(this, 26), dp(this, 28), dp(this, 24));
        panel.setOnClickListener(view -> { }); panel.setClipChildren(false);
        com.sogud.bananatv.PanelMaterial.apply(this, panel, 26);
        TextView heading = text(this, getString(R.string.live_channels), 27, getColor(R.color.ui_text_primary));
        heading.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
        panel.addView(heading);
        androidx.recyclerview.widget.RecyclerView channels = new androidx.recyclerview.widget.RecyclerView(this); channelList = channels;
        channels.setId(android.view.View.generateViewId());
        channels.setPadding(dp(this, 4), dp(this, 4), dp(this, 4), dp(this, 4)); channels.setClipToPadding(false);
        channels.setLayoutManager(new androidx.recyclerview.widget.LinearLayoutManager(this)); channels.setItemAnimator(null);
        channelAdapter = new androidx.recyclerview.widget.RecyclerView.Adapter<ChannelHolder>() {
            private final Map<String, Long> ids = new HashMap<>();
            @Override public ChannelHolder onCreateViewHolder(android.view.ViewGroup parent, int type) {
                android.widget.Button name = button(MediaPlayerActivity.this, "", () -> { });
                name.setFocusableInTouchMode(true);
                name.setBackgroundResource(R.drawable.panel_row);
                name.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
                name.setTextSize(15);
                androidx.recyclerview.widget.RecyclerView.LayoutParams size = new androidx.recyclerview.widget.RecyclerView.LayoutParams(-1, dp(MediaPlayerActivity.this, 46));
                size.bottomMargin = dp(MediaPlayerActivity.this, 6); name.setLayoutParams(size);
                return new ChannelHolder(name);
            }
            @Override public void onBindViewHolder(ChannelHolder holder, int index) {
                LiveTv.Channel channel = offeredChannels.get(index);
                holder.name.setText((channel.id.equals(liveChannelId) ? "✓  " : "") + channel.name);
                holder.name.setSingleLine(true); holder.name.setEllipsize(android.text.TextUtils.TruncateAt.END);
                holder.name.setOnKeyListener((view, code, event) -> {
                    if (code != KeyEvent.KEYCODE_DPAD_LEFT || selectedChannelGroup == null) return false;
                    if (event.getAction() == KeyEvent.ACTION_DOWN) selectedChannelGroup.requestFocus();
                    return true;
                });
                holder.name.setOnClickListener(view -> {
                    dismissChannels(); changeChannel(channel);
                });
            }
            @Override public int getItemCount() { return offeredChannels.size(); }
            @Override public long getItemId(int position) {
                String channel = offeredChannels.get(position).id;
                if (!ids.containsKey(channel)) ids.put(channel, (long) ids.size());
                return ids.get(channel);
            }
        };
        channelAdapter.setHasStableIds(true);
        channels.setAdapter(channelAdapter);
        LinearLayout columns = row(this); columns.setGravity(Gravity.TOP);
        int screenHeight = Math.round(getResources().getDisplayMetrics().heightPixels / getResources().getDisplayMetrics().density);
        int panelHeight = Math.min(300, screenHeight - 220);
        LinearLayout.LayoutParams columnSize = new LinearLayout.LayoutParams(-1, dp(this, panelHeight));
        columnSize.topMargin = dp(this, 20); panel.addView(columns, columnSize);
        android.widget.ScrollView groupScroll = new android.widget.ScrollView(this); groupScroll.setVerticalScrollBarEnabled(false);
        channelGroups = new LinearLayout(this); channelGroups.setOrientation(LinearLayout.VERTICAL); groupScroll.addView(channelGroups);
        columns.addView(groupScroll, new LinearLayout.LayoutParams(dp(this, 120), -1));
        channelGroup("all", getString(R.string.live_all)); channelGroup("favorites", getString(R.string.live_favorites));
        channelGroup("recent", getString(R.string.media_recent));
        String local = getString(R.string.live_local);
        for (String group : liveStore.groups(liveCatalog)) channelGroup("group:" + group, group.startsWith(local + " · ") ? group.substring(local.length() + 3) : group);
        if (selectedChannelGroup == null) { liveStore.group("all"); selectedChannelGroup = (android.widget.Button) channelGroups.getChildAt(0); selectedChannelGroup.setSelected(true); }
        FrameLayout channelContent = new FrameLayout(this);
        LinearLayout.LayoutParams channelSize = new LinearLayout.LayoutParams(0, -1, 1); channelSize.leftMargin = dp(this, 16);
        columns.addView(channelContent, channelSize);
        channelContent.addView(channels, new FrameLayout.LayoutParams(-1, -1));
        channelEmpty = text(this, getString(R.string.live_no_available), 18, getColor(R.color.ui_text_secondary));
        channelEmpty.setGravity(Gravity.CENTER);
        channelContent.addView(channelEmpty, new FrameLayout.LayoutParams(-1, -1));
        LinearLayout actions = row(this); actions.setGravity(Gravity.END); actions.setPadding(0, dp(this, 20), 0, 0);
        addButton(this, actions, getString(R.string.live_browse_settings), () -> {
            dismissChannels(); startActivity(new android.content.Intent(this, LiveActivity.class).putExtra("browse", true));
        });
        addButton(this, actions, getString(R.string.live_return_to_playback), this::dismissChannels); panel.addView(actions);
        refreshChannels();
        int selected = 0;
        for (int i = 0; i < offeredChannels.size(); i++) if (offeredChannels.get(i).id.equals(liveChannelId)) selected = i;
        final int focusIndex = selected;
        channels.addOnChildAttachStateChangeListener(new androidx.recyclerview.widget.RecyclerView.OnChildAttachStateChangeListener() {
            @Override public void onChildViewAttachedToWindow(android.view.View view) {
                int index = channels.getChildAdapterPosition(view);
                if (index == focusIndex) {
                    view.requestFocus(); channels.removeOnChildAttachStateChangeListener(this);
                }
            }
            @Override public void onChildViewDetachedFromWindow(android.view.View view) { }
        });
        FrameLayout.LayoutParams placement = new FrameLayout.LayoutParams(dp(this, 500), -2, Gravity.START | Gravity.CENTER_VERTICAL);
        placement.leftMargin = dp(this, 24); overlay.addView(panel, placement);
        video.hideController(); root.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
        channels.scrollToPosition(selected);
        groupScroll.post(() -> {
            if (channelPanel == overlay && selectedChannelGroup != null)
                groupScroll.scrollTo(0, Math.max(0, selectedChannelGroup.getTop() - dp(this, 100)));
        });
    }
    private void dismissChannels() {
        if (channelPanel == null) return;
        root.removeView(channelPanel);
        channelPanel = null; channelAdapter = null; channelEmpty = null;
        channelGroups = null; selectedChannelGroup = null; channelList = null;
        video.requestFocus();
    }
    private void channelGroup(String key, String label) {
        android.widget.Button group = button(this, label, () -> {
            if (channelList == null || channelList.getChildCount() == 0) return;
            channelList.getChildAt(0).requestFocus();
        });
        group.setTag(key); group.setTextSize(14); group.setSingleLine(true); group.setEllipsize(android.text.TextUtils.TruncateAt.END);
        group.setPadding(dp(this, 10), 0, dp(this, 10), 0);
        group.setSelected(key.equals(liveStore.group()));
        if (key.equals(liveStore.group())) selectedChannelGroup = group;
        group.setOnFocusChangeListener((view, focused) -> {
            if (!focused || channelGroups == null) return;
            liveStore.group(key); selectedChannelGroup = group;
            for (int i = 0; i < channelGroups.getChildCount(); i++) channelGroups.getChildAt(i).setSelected(channelGroups.getChildAt(i) == group);
            refreshChannels();
        });
        group.setOnKeyListener((view, code, event) -> {
            if (code != KeyEvent.KEYCODE_DPAD_RIGHT) return false;
            if (event.getAction() == KeyEvent.ACTION_DOWN && channelList != null && channelList.getChildCount() > 0) channelList.getChildAt(0).requestFocus();
            return true;
        });
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, dp(this, 44)); size.bottomMargin = dp(this, 6);
        channelGroups.addView(group, size);
    }
    private static final class ChannelHolder extends androidx.recyclerview.widget.RecyclerView.ViewHolder {
        final android.widget.Button name;
        ChannelHolder(android.widget.Button name) { super(name); this.name = name; }
    }
    private void changeChannel(LiveTv.Channel channel) {
        autoLive = false;
        if (channel.id.equals(liveChannelId) && player != null && player.isPlaying()) return;
        pauseForChange(); failedLiveLines.clear();
        liveChannel = channel; liveChannelId = channel.id; liveLine = -1; loadLive();
    }
    private void unavailableChannel() {
        if (linePanel != null || exitPanel != null) return;
        MediaPanel panel = new MediaPanel(this, getString(R.string.live_channel_unavailable), liveFailure); linePanel = panel;
        panel.action(getString(R.string.live_channels), () -> { panel.dismiss(); chooseChannel(); });
        panel.action(getString(R.string.media_retry), () -> { panel.dismiss(); failedLiveLines.clear();
            if (liveChannel != null) for (LiveTv.Stream stream : liveChannel.streams) liveStore.retry(stream);
            liveLine = -1; loadLive(); });
        panel.action(getString(R.string.cancel), panel::dismiss);
        panel.setOnDismissListener(ignored -> { if (linePanel == panel) linePanel = null; }); panel.show();
    }
    private void dismissLiveLine() {
        if (linePanel != null) { linePanel.dismiss(); linePanel = null; }
    }
    private void chooseLiveLine(boolean failed) {
        if (!active || liveChannel == null) return;
        if (failed) {
            main.removeCallbacks(stalled);
            if (liveLine >= 0 && liveLine < liveChannel.streams.size()) {
                failedLiveLines.add(liveLine);
                liveStore.failed(liveChannel.streams.get(liveLine), liveFailure.isEmpty() ? getString(R.string.live_unplayable) : liveFailure);
            }
            pauseForChange(); liveLine = -1; showFeedback(getString(R.string.live_using_backup)); loadLive(); return;
        }
        if (linePanel != null) return;
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_lines), liveChannel.name); linePanel = panel;
        int count = 0;
        for (int i = 0; i < liveChannel.streams.size(); i++) {
            if (!liveStore.usable(liveChannel.streams.get(i)) || failedLiveLines.contains(i)) continue;
            int selected = i; count++;
            panel.choice(getString(R.string.live_line_label, i + 1), i == liveLine, () -> {
                pauseForChange(); liveLine = selected; loadLive();
                if (copyingPicture) afterPictureCopy = panel::dismiss;
                else panel.dismiss();
            });
        }
        if (count == 0) panel.content(text(this, getString(R.string.live_channel_unavailable), 18, getColor(R.color.ui_text_secondary)));
        panel.action(getString(R.string.live_check_backups), () -> { panel.dismiss(); checkLiveBackups(); });
        panel.action(getString(R.string.cancel), panel::dismiss);
        panel.setOnDismissListener(ignored -> { if (linePanel == panel) linePanel = null; }); panel.show();
    }
    private void checkLiveBackups() {
        if (liveChannel == null || liveCheckPanel != null) return;
        LiveTv.Channel channel = liveChannel; int playing = liveLine;
        SourceHttp.Scope scope = new SourceHttp.Scope();
        MediaPanel panel = new MediaPanel(this, getString(R.string.live_check_backups), getString(R.string.live_backup_check_description));
        TextView progress = text(this, getString(R.string.live_check_progress, 0, channel.streams.size()), 17, getColor(R.color.ui_text_secondary));
        panel.content(progress); panel.action(getString(R.string.cancel), panel::dismiss); liveCheckPanel = panel;
        panel.setOnDismissListener(ignored -> { scope.cancel(); if (liveCheckPanel == panel) liveCheckPanel = null; }); panel.show();
        worker.execute(() -> {
            try {
                liveStore.checkBackups(channel, playing, scope, count -> main.post(() -> {
                    if (liveCheckPanel == panel) progress.setText(getString(R.string.live_check_progress, count, channel.streams.size()));
                }));
                main.post(() -> {
                    if (!active || liveCheckPanel != panel || liveChannel != channel) return;
                    panel.dismiss(); chooseLiveLine(false);
                });
            } catch (Exception cancelled) { main.post(() -> { if (liveCheckPanel == panel) panel.dismiss(); }); }
        });
    }
    private void adopt(MediaPlaybackSources.Candidate candidate) {
        site = candidate.site; movie = candidate.movie; siteKey = site.key; movieId = movie.id;
        line = candidate.line; episode = candidate.episode;
    }
    private void playbackFailed() {
        if (!live && active && !changingPlayback && pendingRelay != null) {
            JSONObject next = pendingRelay;
            pendingRelay = null;
            if (frameRecorded && player != null) position = Math.max(0, player.getCurrentPosition());
            changingPlayback = true;
            showLoading(getString(R.string.media_relay_retry));
            start(next);
            return;
        }
        clearLoading();
        chooseSource(true);
    }
    private void chooseSource(boolean failed) {
        if (live) { chooseLiveLine(failed); return; }
        if (!active || recovering || recoveryPanel != null) return;
        remember(); main.removeCallbacks(stalled);
        if (player != null) player.pause();
        if (movie == null || site == null) {
            showSourceRecovery(getString(R.string.media_episode_data_unavailable));
            return;
        }
        String current = new MediaPlaybackSources.Candidate(site, movie, line, episode).identity();
        if (failed) {
            failedCandidates.add(current);
            quality.observation(site, movie.lines.get(line).name, "failed", System.currentTimeMillis());
        }
        java.util.Set<String> excluded = new java.util.HashSet<>(failedCandidates); excluded.add(current);
        if (vodRequest != null) vodRequest.cancel();
        vodRequest = new MediaEngine.Cancellation();
        MediaEngine.Cancellation request = vodRequest;
        recovering = true; status.setText(R.string.media_finding_source); video.showController();
        showLoading(getString(R.string.media_finding_source));
        final int ticket = ++generation;
        final Site originalSite = site; final Movie originalMovie = movie; final int originalLine = line, originalEpisode = episode;
        worker.execute(() -> {
            java.util.List<MediaPlaybackSources.Candidate> alternatives = new java.util.ArrayList<>();
            try {
                for (MediaPlaybackSources.Candidate candidate : MediaPlaybackSources.candidates(engine, originalSite, originalMovie,
                        originalLine, originalEpisode, getIntent().getStringExtra("sources"), request)) {
                    if (!excluded.contains(candidate.identity())) alternatives.add(candidate);
                }
                alternatives.sort(java.util.Comparator.comparingLong(candidate -> quality.score(candidate.site, candidate.movie.lines.get(candidate.line).name)));
            } catch (Exception | LinkageError ignored) { }
            main.post(() -> {
                if (!active || ticket != generation) return;
                recovering = false; clearLoading();
                // Only automate a server handoff for the same signed catalog mapping.
                // candidates() already checked title, year, type and episode identity.
                if (failed && originalSite.type >= 0 && engine.server.available()) {
                    String mapped = engine.server.id(originalSite, originalMovie.id);
                    for (MediaPlaybackSources.Candidate candidate : alternatives) {
                        if (candidate.site == engine.server.online && candidate.movie.id.equals(mapped)) {
                            pauseForChange();
                            adopt(candidate);
                            selectFastest = false;
                            load();
                            return;
                        }
                    }
                }
                MediaPanel panel = new MediaPanel(this, getString(R.string.media_switch_source),
                        getString(R.string.media_switch_source_description, time(position)));
                recoveryPanel = panel;
                if (alternatives.isEmpty()) {
                    panel.content(text(this, getString(R.string.media_no_alternative), 18, getColor(R.color.ui_text_secondary)));
                    addSourceSearch(panel);
                }
                for (MediaPlaybackSources.Candidate candidate : alternatives) panel.choice(getString(R.string.media_source_line_title, candidate.site.name, candidate.line + 1), false, () -> {
                    panel.dismiss(); pauseForChange(); adopt(candidate); selectFastest = false; load();
                });
                panel.action(getString(R.string.media_stay), panel::dismiss);
                panel.action(getString(R.string.media_retry), () -> { panel.dismiss(); pauseForChange(); selectFastest = false; load(); });
                panel.setOnDismissListener(ignored -> {
                    if (recoveryPanel != panel) return;
                    recoveryPanel = null;
                    if (failed || (player != null && player.getPlayerError() != null)) status.setText(R.string.media_playback_failed);
                    else status.setText(originalMovie.title + "  " + originalMovie.lines.get(originalLine).episodes.get(originalEpisode).name);
                }); panel.show();
            });
        });
    }
    private void showSourceRecovery(String description) {
        if (!active || recovering || recoveryPanel != null) return;
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_switch_source), description);
        recoveryPanel = panel;
        addSourceSearch(panel);
        panel.action(getString(R.string.media_retry), () -> { panel.dismiss(); load(); });
        panel.action(getString(R.string.cancel), panel::dismiss);
        panel.setOnDismissListener(ignored -> { if (recoveryPanel == panel) recoveryPanel = null; });
        panel.show();
    }
    private void addSourceSearch(MediaPanel panel) {
        String title = movie == null ? getIntent().getStringExtra(SEARCH_TITLE) : movie.title;
        if (title == null || title.isBlank()) return;
        panel.action(getString(R.string.media_search_other_sources), () -> {
            panel.dismiss();
            setResult(RESULT_OK, new Intent().putExtra(SEARCH_TITLE, title));
            finish();
        });
    }
    private void start(JSONObject source) {
        if (copyingPicture) { waitingStream = source; return; }
        main.removeCallbacks(stalled);
        // A relay is tied to this exact episode. Do not copy direct headers to it.
        pendingRelay = !live && site == engine.server.online && source.has("relay")
                ? ServerClient.body("url",source.optString("relay"),"format",source.optString("format")) : null;
        bufferTimeout = pendingRelay == null ? 15000 : source.optInt("directTimeoutMs",6000);
        Map<String, String> headers = new HashMap<>(); JSONObject object = source.optJSONObject("header");
        if (object != null) {
            Iterator<String> keys = object.keys();
            while (keys.hasNext()) { String key = keys.next(); headers.put(key, object.optString(key)); }
        }
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setUserAgent(MediaSourceQuality.USER_AGENT).setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(8000).setReadTimeoutMs(15000).setDefaultRequestProperties(headers);
        boolean create = player == null;
        if (create) {
            player = new ExoPlayer.Builder(this).setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000).build();
            video.setPlayer(player);
        } else player.stop();
        String title = live ? liveChannel.name : movie.title + "  " + movie.lines.get(line).episodes.get(episode).name;
        status.setText(title); provider.setText(live ? getString(R.string.live_controls_hint) : site.name);
        if (create) player.addListener(new Player.Listener() {
            @Override public void onPlayerError(PlaybackException error) {
                android.util.Log.w("BananaPlayback", error.getErrorCodeName());
                if (changingPlayback) return;
                if (live) {
                    if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW && !liveWindowRetried) {
                        boolean resume = player.getPlayWhenReady();
                        liveWindowRetried = true; player.seekToDefaultPosition(); player.prepare(); player.setPlayWhenReady(resume); return;
                    }
                    liveWindowFailure = error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW;
                    liveFailure = liveWindowFailure ? getString(R.string.live_window_expired) : liveStore.failure(error);
                }
                status.setText(R.string.media_playback_failed); playbackFailed();
            }
            @Override public void onRenderedFirstFrame() {
                if (changingPlayback) return;
                clearLoading();
                int ticket = transitionTicket;
                if (transitionPicture.getVisibility() == android.view.View.VISIBLE) {
                    transitionPicture.animate().alpha(0).setDuration(150).withEndAction(() -> {
                        if (ticket == transitionTicket) {
                            transitionPicture.setVisibility(android.view.View.GONE);
                            transitionPicture.setImageDrawable(null);
                        }
                    }).start();
                }
                if (live) {
                    autoLive = false;
                    liveWindowRetried = false; liveWindowFailure = false;
                    if (!frameRecorded) {
                        liveStore.observation(liveChannel.streams.get(liveLine), android.os.SystemClock.elapsedRealtime() - playbackStarted);
                        main.postDelayed(MediaPlayerActivity.this::precheckLiveChannels, 1500);
                    }
                    frameRecorded = true; liveStore.watched(liveChannel); return;
                }
                if (!frameRecorded) {
                    frameRecorded = true;
                    quality.observation(site, movie.lines.get(line).name, "frame", android.os.SystemClock.elapsedRealtime() - playbackStarted);
                }
                failedCandidates.remove(new MediaPlaybackSources.Candidate(site, movie, line, episode).identity());
            }
            @Override public void onPlayWhenReadyChanged(boolean ready, int reason) {
                main.removeCallbacks(stalled);
                if (!active || changingPlayback) return;
                video.setControllerShowTimeoutMs(ready ? 5000 : 0);
                if (!ready && frameRecorded) video.showController();
                if (ready && player.getPlaybackState() == Player.STATE_BUFFERING && !recovering) {
                    if (bufferingStarted == 0) bufferingStarted = android.os.SystemClock.elapsedRealtime();
                    main.postDelayed(stalled, bufferTimeout);
                }
            }
            @Override public void onPlaybackStateChanged(int state) {
                main.removeCallbacks(stalled);
                // The previous stream can still report READY after its line has been reset.
                if (!active || changingPlayback) return;
                if (live && state == Player.STATE_READY) {
                    boolean audio = false, picture = false;
                    for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
                        if (group.getType() == C.TRACK_TYPE_VIDEO) picture = true;
                        if (group.getType() == C.TRACK_TYPE_AUDIO) audio = true;
                    }
                    if (audio && !picture) { liveFailure = getString(R.string.live_audio_only); playbackFailed(); return; }
                }
                if (state == Player.STATE_BUFFERING && player.getPlayWhenReady()) {
                    if (frameRecorded) showLoading(getString(R.string.media_buffering));
                    bufferingStarted = android.os.SystemClock.elapsedRealtime(); main.postDelayed(stalled, bufferTimeout);
                } else if (state == Player.STATE_READY && bufferingStarted > 0) {
                    if (frameRecorded) clearLoading();
                    if (live) {
                        if (frameRecorded) liveStore.buffering(liveChannel.streams.get(liveLine), android.os.SystemClock.elapsedRealtime() - bufferingStarted);
                    } else if (!seeking) quality.observation(site, movie.lines.get(line).name, "buffer", android.os.SystemClock.elapsedRealtime() - bufferingStarted);
                    bufferingStarted = 0; seeking = false;
                }
                if (state == Player.STATE_ENDED) { if (live) playbackFailed(); else step(1); }
            }
        });
        MediaItem.Builder item = new MediaItem.Builder().setUri(source.optString("url"));
        // Three long HLS segments can otherwise place startup at the expiring edge of the window.
        if (live) item.setLiveConfiguration(new MediaItem.LiveConfiguration.Builder().setTargetOffsetMs(6000).build());
        String format = source.optString("format").toLowerCase(java.util.Locale.ROOT);
        if (format.equals("m3u8") || format.equals("hls") || format.equals("application/x-mpegurl") || format.equals("application/vnd.apple.mpegurl"))
            item.setMimeType("application/x-mpegURL");
        if (format.equals("mpd") || format.equals("dash") || format.equals("application/dash+xml")) item.setMimeType("application/dash+xml");
        playbackStarted = android.os.SystemClock.elapsedRealtime(); bufferingStarted = 0; frameRecorded = false; seeking = false;
        liveFailure = ""; liveWindowRetried = false; liveWindowFailure = false;
        player.setPlaybackSpeed(playbackSpeed);
        player.setMediaSource(new DefaultMediaSourceFactory(http).createMediaSource(item.build()));
        if (live) player.seekToDefaultPosition(); else player.seekTo(Math.max(0, position));
        changingPlayback = false; player.prepare(); player.play();
        if (episodeAction != null) episodeAction.setVisibility(movie.lines.get(line).episodes.size() > 1 ? android.view.View.VISIBLE : android.view.View.GONE);
        video.hideController(); video.requestFocus();
    }
    private void step(int delta) {
        if (live) {
            if (liveCatalog == null || liveChannel == null) return;
            java.util.List<LiveTv.Channel> channels = liveStore.channels(liveCatalog, true);
            if (channels.isEmpty()) { showFeedback(getString(R.string.live_group_empty)); return; }
            int index = channels.indexOf(liveChannel);
            int next = index < 0 ? (delta > 0 ? 0 : channels.size() - 1) : (index + delta + channels.size()) % channels.size();
            dismissLiveLine(); changeChannel(channels.get(next)); return;
        }
        if (movie == null) return;
        int next = episode + delta;
        if (next < 0 || next >= movie.lines.get(line).episodes.size()) return;
        remember(); pauseForChange(); episode = next; position = 0; load();
    }
    private void chooseEpisode() {
        if (movie == null) {
            showSourceRecovery(getString(R.string.media_episode_data_unavailable));
            return;
        }
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_episodes), null); episodePanel = panel;
        java.util.List<Episode> episodes = movie.lines.get(line).episodes;
        android.widget.GridLayout grid = new android.widget.GridLayout(this); grid.setColumnCount(6);
        for (int i = 0; i < episodes.size(); i++) {
            int selected = i;
            android.widget.Button choice = button(this, episodes.get(i).name, () -> {
                panel.dismiss();
                if (selected == episode) return;
                remember(); pauseForChange(); episode = selected; position = 0; load();
            });
            choice.setTextSize(14); choice.setPadding(dp(this, 6), 0, dp(this, 6), 0);
            choice.setSingleLine(true); choice.setEllipsize(android.text.TextUtils.TruncateAt.END); choice.setSelected(selected == episode);
            android.widget.GridLayout.LayoutParams size = new android.widget.GridLayout.LayoutParams();
            size.width = dp(this, 68); size.height = dp(this, 44); size.setMargins(0, 0, i % 6 == 5 ? 0 : dp(this, 8), dp(this, 8));
            grid.addView(choice, size);
        }
        panel.content(grid); panel.action(getString(R.string.cancel), panel::dismiss);
        panel.setOnDismissListener(ignored -> { if (episodePanel == panel) episodePanel = null; }); panel.show();
        grid.post(() -> { if (episodePanel == panel && episode < grid.getChildCount()) grid.getChildAt(episode).requestFocus(); });
    }
    private void showSettingsPanel(MediaPanel panel) {
        settingsPanel = panel;
        panel.setOnDismissListener(ignored -> { if (settingsPanel == panel) settingsPanel = null; });
        panel.show();
    }
    private void playbackSettings() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_player_settings), null);
        if (live) {
            panel.choice(getString(R.string.live_channels), false, () -> { panel.dismiss(); chooseChannel(); });
            panel.choice(getString(R.string.media_lines), false, () -> { panel.dismiss(); chooseLiveLine(false); });
            if (liveChannel != null) panel.choice(getString(liveStore.favorite(liveChannel) ? R.string.live_unfavorite : R.string.live_favorite), false, () -> {
                liveStore.toggleFavorite(liveChannel); panel.dismiss();
            });
        } else {
            if (movie != null && movie.lines.size() > 1) panel.choice(getString(R.string.media_lines), false, () -> { panel.dismiss(); chooseLine(); });
            panel.choice(getString(R.string.media_playback_speed) + "  " + playbackSpeed + "×", false, () -> { panel.dismiss(); chooseSpeed(); });
        }
        panel.choice(getString(R.string.media_audio_track), false, () -> { panel.dismiss(); chooseTrack(C.TRACK_TYPE_AUDIO); });
        panel.choice(getString(R.string.media_subtitle_track), false, () -> { panel.dismiss(); chooseTrack(C.TRACK_TYPE_TEXT); });
        panel.choice(getString(R.string.media_picture_size), false, () -> { panel.dismiss(); choosePictureSize(); });
        showSettingsPanel(panel);
    }
    private void chooseSpeed() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_playback_speed), null);
        for (float speed : new float[]{0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f}) {
            panel.choice(speed + "×", speed == playbackSpeed, () -> {
                playbackSpeed = speed; getPreferences(MODE_PRIVATE).edit().putFloat("speed", speed).apply();
                if (player != null) player.setPlaybackSpeed(speed);
                panel.dismiss(); showFeedback(getString(R.string.media_playback_speed) + " " + speed + "×");
            });
        }
        showSettingsPanel(panel);
    }
    private void choosePictureSize() {
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_picture_size), null);
        int[] modes = {AspectRatioFrameLayout.RESIZE_MODE_FIT, AspectRatioFrameLayout.RESIZE_MODE_ZOOM, AspectRatioFrameLayout.RESIZE_MODE_FILL};
        int[] labels = {R.string.media_picture_fit, R.string.media_picture_zoom, R.string.media_picture_fill};
        for (int i = 0; i < modes.length; i++) {
            int mode = modes[i];
            panel.choice(getString(labels[i]), pictureSize == mode, () -> {
                pictureSize = mode; video.setResizeMode(mode);
                getPreferences(MODE_PRIVATE).edit().putInt("picture_size", mode).apply(); panel.dismiss();
            });
        }
        showSettingsPanel(panel);
    }
    private void chooseTrack(int type) {
        if (player == null) return;
        java.util.List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
        boolean available = false;
        for (Tracks.Group group : groups) if (group.getType() == type && group.isSupported()) available = true;
        MediaPanel panel = new MediaPanel(this, getString(type == C.TRACK_TYPE_AUDIO ? R.string.media_audio_track : R.string.media_subtitle_track),
                available ? null : getString(R.string.media_no_tracks));
        panel.choice(getString(R.string.media_track_auto), false, () -> {
            if (player != null) player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .clearOverridesOfType(type).setTrackTypeDisabled(type, false).build());
            panel.dismiss();
        });
        if (type == C.TRACK_TYPE_TEXT) panel.choice(getString(R.string.media_subtitle_off),
                player.getTrackSelectionParameters().disabledTrackTypes.contains(type), () -> {
                    if (player != null) player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                            .clearOverridesOfType(type).setTrackTypeDisabled(type, true).build());
                    panel.dismiss();
                });
        DefaultTrackNameProvider names = new DefaultTrackNameProvider(getResources());
        for (Tracks.Group group : groups) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                int track = i;
                panel.choice(names.getTrackName(group.getTrackFormat(i)), group.isTrackSelected(i), () -> {
                    if (player != null) player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                            .setTrackTypeDisabled(type, false).setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), track)).build());
                    panel.dismiss();
                });
            }
        }
        showSettingsPanel(panel);
    }
    private void seek(long delta) {
        if (player == null || !player.isCurrentMediaItemSeekable()) return;
        long target = Math.max(0, player.getCurrentPosition() + delta);
        long duration = player.getDuration();
        // Seeking at the end should not accidentally select the next episode.
        if (duration > 0) target = Math.min(target, Math.max(0, duration - 1000));
        seeking = true; player.seekTo(target);
        showFeedback(time(target) + " / " + time(duration));
    }
    private void showFeedback(String value) {
        feedback.setText(value); feedback.setVisibility(android.view.View.VISIBLE);
        main.removeCallbacks(hideFeedback); main.postDelayed(hideFeedback, 1500);
    }
    private void showLoading(String value) {
        loading = true; main.removeCallbacks(hideFeedback);
        feedback.setText(value); feedback.setVisibility(android.view.View.VISIBLE);
    }
    private void clearLoading() {
        loading = false; main.removeCallbacks(hideFeedback); feedback.setVisibility(android.view.View.GONE);
    }
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (channelPanel != null) {
            if (code == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) dismissChannels();
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
        if (code == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) onBackPressed();
            return true;
        }
        if (code == KeyEvent.KEYCODE_MENU) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) playbackSettings();
            return true;
        }
        boolean hidden = !video.isControllerFullyVisible();
        if (live) {
            boolean previous = code == KeyEvent.KEYCODE_CHANNEL_UP || (hidden && code == KeyEvent.KEYCODE_DPAD_UP);
            boolean next = code == KeyEvent.KEYCODE_CHANNEL_DOWN || (hidden && code == KeyEvent.KEYCODE_DPAD_DOWN);
            if (previous || next) {
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) step(previous ? -1 : 1);
                return true;
            }
            if (hidden && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) chooseChannel();
                return true;
            }
        }
        boolean toggle = code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                || (hidden && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER));
        boolean backward = code == KeyEvent.KEYCODE_MEDIA_REWIND || (hidden && code == KeyEvent.KEYCODE_DPAD_LEFT);
        boolean forward = code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || (hidden && code == KeyEvent.KEYCODE_DPAD_RIGHT);
        if (toggle || backward || forward || code == KeyEvent.KEYCODE_MEDIA_PLAY || code == KeyEvent.KEYCODE_MEDIA_PAUSE) {
            boolean center = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER;
            if (event.getAction() == (center ? KeyEvent.ACTION_UP : KeyEvent.ACTION_DOWN) && player != null) {
                if (backward || forward) seek(backward ? -10000 : 10000);
                else if (event.getRepeatCount() == 0) {
                    if (code == KeyEvent.KEYCODE_MEDIA_PLAY) player.play();
                    else if (code == KeyEvent.KEYCODE_MEDIA_PAUSE || player.getPlayWhenReady()) player.pause();
                    else player.play();
                    showFeedback(getString(player.getPlayWhenReady() ? R.string.media_playing : R.string.media_paused)
                            + " · " + time(player.getCurrentPosition()));
                }
            }
            return true;
        }
        if (hidden && (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) video.showController();
            return true;
        }
        return super.dispatchKeyEvent(event);
    }
    @Override public void onBackPressed() {
        if (!video.isControllerFullyVisible()) { video.showController(); return; }
        confirmExit(false);
    }
    private void chooseLine() {
        if (live) { chooseLiveLine(false); return; }
        if (movie == null) return;
        MediaPanel panel = new MediaPanel(this, getString(R.string.media_lines), null); linePanel = panel;
        for (int i = 0; i < movie.lines.size(); i++) {
            int selected = i;
            panel.choice(getString(R.string.media_line_number, i + 1), selected == line, () -> {
                panel.dismiss(); if (selected == line) return;
                int matching = MediaPlaybackSources.matchEpisode(movie.lines.get(line), episode, movie.lines.get(selected),
                        MediaCategories.kind(movie.type).equals("movie"));
                if (matching < 0) { showFeedback(getString(R.string.media_episode_mismatch)); return; }
                remember(); pauseForChange(); line = selected; episode = matching; load();
            });
        }
        panel.setOnDismissListener(ignored -> { if (linePanel == panel) linePanel = null; }); panel.show();
    }
    private void confirmExit(boolean home) {
        if (!active) return;
        if (exitPanel != null) {
            if (!home || exitToHome) return;
            exitPanel.dismiss();
        }
        exitToHome = home;
        MediaPanel panel = new MediaPanel(this, getString(home ? R.string.media_home_title : R.string.media_exit_title),
                getString(live ? R.string.media_live_exit_description : R.string.media_exit_description));
        exitPanel = panel;
        panel.action(getString(R.string.media_keep_watching), () -> { panel.dismiss(); video.hideController(); });
        panel.action(getString(home ? R.string.media_home_confirm : R.string.media_exit_confirm), () -> {
            panel.dismiss(); remember();
            if (home) startActivity(new android.content.Intent(this, com.sogud.bananatv.MainActivity.class)
                    .setAction(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_HOME)
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK | android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP));
            finish();
        });
        panel.setOnDismissListener(ignored -> { if (exitPanel == panel) exitPanel = null; }); panel.show();
    }
    private void pauseForChange() {
        changingPlayback = true;
        if (livePrechecks != null) livePrechecks.cancel(); liveChecksStarted = false;
        if (vodRequest != null) vodRequest.cancel();
        if (liveRequest != null) liveRequest.cancel();
        main.removeCallbacks(stalled);
        if (player != null) player.pause();
        if (!live || !frameRecorded) return;
        if (transitionPicture.getVisibility() == android.view.View.VISIBLE) {
            transitionTicket++;
            transitionPicture.animate().cancel(); transitionPicture.setAlpha(1f);
            return;
        }
        android.view.View surface = video.getVideoSurfaceView();
        if (!(surface instanceof android.view.SurfaceView) || surface.getWidth() <= 0 || surface.getHeight() <= 0) return;
        int ticket = ++transitionTicket;
        waitingStream = null; copyingPicture = true;
        int width = Math.min(1280, surface.getWidth());
        int height = Math.max(1, Math.round((float) surface.getHeight() * width / surface.getWidth()));
        try {
            android.graphics.Bitmap picture = android.graphics.Bitmap.createBitmap(width, height, android.graphics.Bitmap.Config.ARGB_8888);
            android.view.PixelCopy.request((android.view.SurfaceView) surface, picture,
                    result -> finishPictureCopy(ticket, result == android.view.PixelCopy.SUCCESS ? picture : null), main);
            main.postDelayed(() -> finishPictureCopy(ticket, null), 180);
        } catch (IllegalArgumentException | IllegalStateException error) { finishPictureCopy(ticket, null); }
    }
    private void finishPictureCopy(int ticket, android.graphics.Bitmap picture) {
        if (!active || ticket != transitionTicket || !copyingPicture) return;
        copyingPicture = false;
        if (picture != null) {
            transitionPicture.animate().cancel(); transitionPicture.setAlpha(1f);
            transitionPicture.setImageBitmap(picture); transitionPicture.setVisibility(android.view.View.VISIBLE);
        }
        Runnable afterCopy = afterPictureCopy; afterPictureCopy = null;
        if (afterCopy != null) afterCopy.run();
        JSONObject pending = waitingStream; waitingStream = null;
        if (pending != null) start(pending);
    }
    private void remember() {
        if (live) return;
        if (!frameRecorded || changingPlayback) return;
        if (player == null || movie == null || site == null) return;
        if (player.getPlaybackState() == Player.STATE_IDLE) return;
        position = player.getCurrentPosition();
        engine.remember(site, movie, line, episode, position, Math.max(0, player.getDuration()), getIntent().getStringExtra("sources"));
    }
    private void release() {
        transitionTicket++; copyingPicture = false; waitingStream = null; afterPictureCopy = null;
        transitionPicture.animate().cancel(); transitionPicture.setVisibility(android.view.View.GONE); transitionPicture.setImageDrawable(null);
        if (vodRequest != null) vodRequest.cancel();
        if (playbackTask != null) playbackTask.cancel(true);
        if (liveRequest != null) { liveRequest.cancel(); liveRequest = null; }
        if (player == null) return;
        main.removeCallbacks(stalled); video.setPlayer(null); player.release(); player = null;
    }
    @Override protected void onStop() {
        if (homeReceiverRegistered) { unregisterReceiver(homeReceiver); homeReceiverRegistered = false; }
        if (livePrechecks != null) livePrechecks.cancel(); liveChecksStarted = false;
        dismissChannels();
        if (exitPanel != null) exitPanel.dismiss();
        if (liveCheckPanel != null) liveCheckPanel.dismiss();
        if (settingsPanel != null) settingsPanel.dismiss();
        if (linePanel != null) linePanel.dismiss();
        if (episodePanel != null) episodePanel.dismiss();
        if (recoveryPanel != null) recoveryPanel.dismiss(); main.removeCallbacks(stalled);
        active = false; generation++; main.removeCallbacks(save); main.removeCallbacks(hideFeedback); remember(); release(); super.onStop();
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        if (live) { state.putString("live_channel", liveChannelId); state.putInt("live_line", liveLine); }
        remember(); state.putString("site", siteKey); state.putString("id", movieId); state.putInt("line", line); state.putInt("episode", episode); state.putLong("position", position); super.onSaveInstanceState(state);
    }
    @Override protected void onDestroy() {
        worker.shutdownNow(); liveChecks.shutdownNow(); main.removeCallbacksAndMessages(null); release(); super.onDestroy();
    }
}
