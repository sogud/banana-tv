package com.sogud.bananatv.media;

import android.app.Activity;
import android.content.SharedPreferences;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.sogud.bananatv.R;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONObject;
import static com.sogud.bananatv.media.MediaViews.*;
import static com.sogud.bananatv.media.ServerClient.body;

public final class ServerActivity extends Activity {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService probes=Executors.newFixedThreadPool(5);
    private SharedPreferences preferences;
    private LinearLayout list;
    private int generation;

    @Override protected void onCreate(Bundle state) {
        com.sogud.bananatv.AppTheme.apply(this);
        super.onCreate(state);
        preferences = getSharedPreferences("banana_server", MODE_PRIVATE);
        discover();
    }
    private void toast(int message) { Toast.makeText(this,message,Toast.LENGTH_SHORT).show(); }

    private NsdManager.DiscoveryListener discovery;
    private void stopDiscovery(){
        if(discovery==null)return;
        try{getSystemService(NsdManager.class).stopServiceDiscovery(discovery);}
        catch(RuntimeException ignored){}
        discovery=null;
    }

    // Discovery never forwards a paired device token to a newly advertised host.
    private void discover(){
        stopDiscovery();
        int ticket=++generation;
        frame(getString(R.string.server_finding));
        choice(getString(R.string.server_manual),()->pairingForm("",false));
        NsdManager manager=getSystemService(NsdManager.class);
        java.util.Set<String> checked=new java.util.HashSet<>();
        Consumer<String> probe=address->{
            if(ticket!=generation||address.isEmpty()||checked.size()>=8||!checked.add(address))return;
            probes.execute(()->{
                try{
                    ServerClient candidate=new ServerClient(address,"");
                    if(!"ok".equals(candidate.request("health",null).optString("status")))return;
                    if(!candidate.request("account",body("action","status")).has("initialized"))return;
                    main.post(()->{
                        if(ticket==generation&&!isFinishing())pairingForm(candidate.base,false);
                    });
                }catch(Exception ignored){ /* Keep listening for other announcements. */ }
            });
        };
        discovery=new NsdManager.DiscoveryListener(){
            public void onDiscoveryStarted(String type){}
            public void onDiscoveryStopped(String type){}
            public void onStartDiscoveryFailed(String type,int code){}
            public void onStopDiscoveryFailed(String type,int code){}
            public void onServiceLost(NsdServiceInfo info){}
            public void onServiceFound(NsdServiceInfo info){
                if(!info.getServiceName().startsWith("Banana TV"))return;
                try{
                    manager.resolveService(info,new NsdManager.ResolveListener(){
                        public void onResolveFailed(NsdServiceInfo service,int code){}
                        public void onServiceResolved(NsdServiceInfo service){
                            java.net.InetAddress host=service.getHost();
                            if(!(host instanceof java.net.Inet4Address)||!host.isSiteLocalAddress())return;
                            main.post(()->probe.accept("http://"+host.getHostAddress()+":"+service.getPort()));
                        }
                    });
                }catch(RuntimeException ignored){}
            }
        };
        try{manager.discoverServices("_bananatv._tcp.",NsdManager.PROTOCOL_DNS_SD,discovery);}
        catch(RuntimeException unavailable){stopDiscovery();}
        probe.accept(preferences.getString("url",""));
        main.postDelayed(()->probe.accept(getString(R.string.banana_home_hint)),1800);
        main.postDelayed(()->{if(ticket==generation)pairingForm("",true);},6500);
    }

    private void pairingForm(String address,boolean timeout){
        stopDiscovery();
        generation++;
        boolean found=!address.isEmpty();
        String title=found?getString(R.string.server_found,Uri.parse(address).getHost()):
                getString(timeout?R.string.server_not_found:R.string.server_connect);
        frame(title);
        EditText url = new EditText(this);
        url.setSingleLine();
        url.setHint(R.string.server_url);
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(found?address:preferences.getString("url", ""));
        if(!found)list.addView(url);
        EditText code = new EditText(this);
        code.setHint(R.string.server_code);
        code.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        list.addView(code);
        if(!found)url.requestFocus();
        View.OnKeyListener move = (field, key, event) -> {
            if (key != KeyEvent.KEYCODE_DPAD_DOWN && key != KeyEvent.KEYCODE_DPAD_UP) return false;
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                int direction = key == KeyEvent.KEYCODE_DPAD_DOWN ? View.FOCUS_DOWN : View.FOCUS_UP;
                View next = field.focusSearch(direction);
                if (next != null) next.requestFocus();
            }
            return true;
        };
        url.setOnKeyListener(move);
        code.setOnKeyListener(move);
        choice(getString(R.string.server_scan), () -> {
            try {
                ServerClient candidate=new ServerClient(url.getText().toString(),"");
                request(candidate,"account",body("action","scan"),result -> {
                    frame(getString(R.string.server_scan));
                    String link=candidate.base+"/#tv="+result.optString("id");
                    list.addView(pairing(this,link,getString(R.string.server_scan_hint)));
                    choice(getString(R.string.server_back),this::discover);
                    poll(candidate,result,generation);
                });
            }catch(IllegalArgumentException e){toast(R.string.server_error);}
        });
        choice(getString(R.string.server_pair), () -> {
            try {
                ServerClient candidate = new ServerClient(url.getText().toString(), "");
                request(candidate, "pair", body("name", "Android TV", "code", code.getText().toString().trim()), result -> {
                    joined(candidate,result);
                });
            } catch (IllegalArgumentException error) { toast(R.string.server_error); }
        });
        if(found){
            choice(getString(R.string.server_manual),()->pairingForm("",false));
            list.getChildAt(1).requestFocus();
        }
        choice(getString(R.string.server_rediscover),this::discover);
    }

    private void joined(ServerClient candidate,JSONObject result) {
        ServerClient client=new ServerClient(candidate.base,result.optString("token"));
        preferences.edit().putString("url",client.base).putString("token",client.token).apply();
        setResult(RESULT_OK); finish();
    }

    private void poll(ServerClient candidate,JSONObject scan,int ticket){
        main.postDelayed(()->{
            if(ticket!=generation || isDestroyed() || isFinishing())return;
            request(candidate,"account",body("action","poll","id",scan.optString("id"),"poll",scan.optString("poll")),result->{
                if(result.optBoolean("pending"))poll(candidate,scan,generation);
                else joined(candidate,result);
            });
        },2000);
    }

    private void request(ServerClient server, String path, JSONObject data, Consumer<JSONObject> receive) {
        int ticket = ++generation;
        io.execute(() -> {
            try {
                JSONObject result = server.request(path, data);
                main.post(() -> {
                    if (ticket == generation && !isDestroyed()) {
                        try { receive.accept(result); }
                        catch (RuntimeException invalidResponse) { toast(R.string.server_error); }
                    }
                });
            } catch (Exception error) {
                main.post(() -> {
                    if (ticket != generation || isDestroyed()) return;
                    toast(R.string.server_error);
                });
            }
        });
    }

    private void frame(String title) {

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(getColor(R.color.ui_background));
        root.setPadding(dp(this,36), dp(this,24), dp(this,36), dp(this,16));
        TextView heading = text(this, title, 24, getColor(R.color.ui_text_primary));
        root.addView(heading);
        ScrollView scroll = new ScrollView(this);
        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(dp(this,12),dp(this,12),dp(this,12),dp(this,12));
        scroll.addView(list);
        root.addView(scroll, new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root);

    }

    private void choice(String name, Runnable select) {
        Button item = button(this, name, select);
        item.setMaxLines(2);
        LinearLayout.LayoutParams slot = new LinearLayout.LayoutParams(-1,dp(this,54));
        slot.bottomMargin = dp(this,8);
        list.addView(item,slot);
    }


    @Override protected void onDestroy() {
        generation++;
        stopDiscovery();
        main.removeCallbacksAndMessages(null);
        probes.shutdownNow();
        io.shutdownNow();
        super.onDestroy();
    }
}
