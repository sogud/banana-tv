package com.sogud.bananatv.media;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.media3.exoplayer.ExoPlayer;
import com.sogud.bananatv.source.script.ScriptSession;
import com.sogud.bananatv.source.script.ScriptWorkerClient;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import static com.sogud.bananatv.media.MediaModels.*;

/** Original fixtures in a disposable emulator package, including real playback and process death. */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
public final class PythonIntegrationProbe {
    private final Instrumentation probe;
    private String base;
    private int checks;
    private PythonIntegrationProbe(Instrumentation probe, String base) { this.probe = probe; this.base = base; }
    public static void run(Instrumentation probe, String base) { new PythonIntegrationProbe(probe, base).run(); }
    private void require(boolean value, String name) {
        if (!value) throw new AssertionError(name);
        checks++; Bundle status = new Bundle(); status.putString("check", name); probe.sendStatus(0, status);
    }
    private String asset(String name) throws Exception {
        try (java.io.InputStream input = probe.getContext().getAssets().open(name)) {
            return new String(input.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        }
    }
    private ScriptWorkerClient.Source source(String owner, String code) throws Exception {
        Map<String, String> modules = new HashMap<>(); modules.put("source.py", code); modules.put("helper.py", asset("helper.py"));
        return new ScriptWorkerClient.Source("source.py", modules, owner, ScriptWorkerClient.Profile.PYTHON,
                new JSONArray().put(new JSONObject().put("base", base).toString()).put("http://127.0.0.1/fixture"));
    }
    private JSONObject home(ScriptWorkerClient worker) throws Exception {
        return new JSONObject(worker.call(ScriptSession.Operation.HOME, new JSONArray().put(true), 15000));
    }
    private void workerChecks() throws Exception {
        String owner = "python-original-" + UUID.randomUUID(), code = asset("source.py");
        ExecutorService executor = Executors.newSingleThreadExecutor();
        Map<String, String> js = Map.of("source.js", "let n=0;export default {home(){return {n:++n};}};");
        ScriptWorkerClient.Source other = new ScriptWorkerClient.Source("source.js", js, "javascript-original-" + UUID.randomUUID(),
                ScriptWorkerClient.Profile.NONE, new JSONArray());
        try (ScriptWorkerClient worker = ScriptWorkerClient.open(probe.getTargetContext(), source(owner, code), 20000);
             ScriptWorkerClient observer = ScriptWorkerClient.open(probe.getTargetContext(), source(owner, code), 20000);
             ScriptWorkerClient javascript = ScriptWorkerClient.open(probe.getTargetContext(), other, 15000)) {
            JSONObject first = home(worker), second = home(worker);
            require(first.getInt("count") == 1 && second.getInt("count") == 2, "python_state_and_helper_import_persist_between_calls");
            require(new JSONObject(worker.call(ScriptSession.Operation.CATEGORY,
                    new JSONArray().put("film").put("1").put(true).put(new JSONObject()), 15000)).getJSONArray("list").length() == 1,
                    "python_requests_reads_original_loopback_catalogue");
            boolean redacted = false;
            try { worker.call(ScriptSession.Operation.SEARCH, new JSONArray().put("explode").put(false).put("1"), 3000); }
            catch (IOException error) { redacted = !error.toString().contains("private") && !error.toString().contains("example.invalid"); }
            require(redacted && home(worker).getInt("count") == 3, "python_source_error_is_redacted_and_session_remains_usable");
            JSONArray crypto = new JSONArray(worker.call(ScriptSession.Operation.PROXY,
                    new JSONArray().put(new JSONObject().put("kind", "crypto")), 15000));
            require(crypto.getJSONObject(2).getString("__banana_bytes").equals("ZulL1O+KLDuITPpZyjQrLg=="),
                    "python_native_crypto_packages_match_aes_known_vector_and_preserve_binary");
            Future<Boolean> loop = executor.submit(() -> {
                try { worker.call(ScriptSession.Operation.SEARCH, new JSONArray().put("loop").put(false).put("1"), 30000); return false; }
                catch (IOException expected) { return true; }
            });
            boolean entered = false;
            for (int attempt = 0; attempt < 60 && !entered; attempt++) {
                JSONArray reply = new JSONArray(observer.call(ScriptSession.Operation.PROXY, new JSONArray().put(new JSONObject()), 3000));
                entered = new JSONObject(reply.getString(2)).optString("loop").equals("entered");
                if (!entered) Thread.sleep(50);
            }
            require(entered, "python_native_loop_started_before_cancellation");
            worker.cancel(); require(loop.get(7, TimeUnit.SECONDS), "python_cancel_terminates_owned_native_loop");
            require(home(worker).getInt("inits") == 3 && home(observer).getInt("count") == 1,
                    "python_recovery_keeps_durable_storage_and_other_worker_state");
            require(new JSONObject(javascript.call(ScriptSession.Operation.HOME, new JSONArray(), 3000)).getInt("n") == 1,
                    "python_cancellation_does_not_terminate_javascript_worker");
            long start = SystemClock.elapsedRealtime(); boolean deadline = false;
            try { worker.call(ScriptSession.Operation.SEARCH, new JSONArray().put("loop").put(false).put("1"), 700); }
            catch (IOException expected) { deadline = true; }
            require(deadline && SystemClock.elapsedRealtime() - start < 7000 && home(worker).getInt("inits") == 4,
                    "python_hard_timeout_and_next_call_recovery");
        } finally { executor.shutdownNow(); }
        for (int lease = 0; lease < 2; lease++) {
            try (ScriptWorkerClient fresh = ScriptWorkerClient.open(probe.getTargetContext(), source("python-reuse-" + UUID.randomUUID(), code), 20000)) {
                require(home(fresh).getInt("marker") == 1, "python_reused_slot_does_not_inherit_previous_source_module_globals_" + lease);
            }
        }
    }
    private void appChecks() throws Exception {
        MediaEngine engine = MediaEngine.get(probe.getTargetContext());
        engine.importSource(base + "/config.json"); engine.autoRefresh(false);
        Site site = engine.site("python-original");
        Page home = engine.home(site);
        require(home.categories.size() == 1 && home.movies.size() == 1, "python_app_catalogue_uses_existing_models");
        require(engine.search(site, "sample", 1).movies.size() == 1, "python_app_search");
        require(engine.category(site, "film", 1).movies.size() == 1, "python_app_category");
        Movie movie = engine.detail(site, "sample");
        require(movie.lines.size() == 1 && movie.lines.get(0).episodes.size() == 2, "python_app_detail_retains_episode_list");
        require(engine.resolve(site, movie, 0, 0).getString("url").equals(base + "/clip.mp4"), "python_app_resolve");
        engine.enableSites(java.util.Collections.emptySet());
        Activity player = probe.startActivitySync(new Intent(probe.getTargetContext(), MediaPlayerActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("site", site.key).putExtra("id", "sample").putExtra("line", 0).putExtra("episode", 0));
        try {
            java.lang.reflect.Field field = MediaPlayerActivity.class.getDeclaredField("player"); field.setAccessible(true);
            final long[] position = {0}; final int[] frames = {0};
            for (int attempt = 0; attempt < 100 && (position[0] < 1600 || frames[0] < 10); attempt++) {
                Thread.sleep(100);
                probe.runOnMainSync(() -> {
                    try {
                        ExoPlayer video = (ExoPlayer) field.get(player);
                        if (video == null) return;
                        video.setVolume(0); position[0] = video.getCurrentPosition();
                        androidx.media3.exoplayer.DecoderCounters counters = video.getVideoDecoderCounters();
                        if (counters != null) { counters.ensureUpdated(); frames[0] = counters.renderedOutputBufferCount; }
                    } catch (IllegalAccessException error) { throw new IllegalStateException(error); }
                });
            }
            require(position[0] >= 1600 && frames[0] >= 10, "python_app_actual_player_decodes_video_and_advances");
        } finally { probe.runOnMainSync(player::finish); probe.waitForIdleSync(); }
    }
    private void run() {
        Bundle result = new Bundle();
        try {
            if (!probe.getTargetContext().getPackageName().equals("com.sogud.bananatv.mediatest") || base == null
                    || !base.startsWith("http://127.0.0.1:") || !android.os.Build.HARDWARE.equals("ranchu"))
                throw new IllegalStateException("Disposable emulator fixture required");
            new MediaSourceQuality(probe.getTargetContext(), MediaEngine.get(probe.getTargetContext())).automatic(false);
            workerChecks(); appChecks(); result.putString("result", "PASS"); result.putInt("checks", checks);
            probe.finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("result", "FAIL"); result.putString("error", error.getClass().getSimpleName());
            result.putString("message", String.valueOf(error.getMessage())); probe.finish(Activity.RESULT_CANCELED, result);
        }
    }
}
