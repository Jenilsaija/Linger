package app.linger.terminal;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;

/** Plain TCP connections for the phone's own SSH client. SSH encrypts everything that passes through here. */
@CapacitorPlugin(name = "LingerNet", permissions = { @Permission(alias = "lan", strings = { LingerNetPlugin.LAN }) })
public class LingerNetPlugin extends Plugin {

    static final String LAN = "android.permission.ACCESS_LOCAL_NETWORK"; // needed from Android 17 for addresses on the same network
    private static final int MAX = 8, TIMEOUT = 15000;

    private static final class Conn {
        final Socket socket;
        final ExecutorService writer = Executors.newSingleThreadExecutor();
        final Semaphore room = new Semaphore(16); // unread blocks on their way to the page; reading waits when it falls behind

        Conn(Socket s) { socket = s; }

        void close() { try { socket.close(); } catch (IOException e) { /* closed */ } writer.shutdown(); room.release(1 << 10); }
    }

    private final Map<Integer, Conn> conns = new ConcurrentHashMap<>();
    private final AtomicInteger next = new AtomicInteger(1);
    private final ExecutorService dialer = Executors.newCachedThreadPool();

    @PluginMethod
    public void connect(PluginCall call) {
        final String host = call.getString("host", "");
        final Integer port = call.getInt("port");
        if (host.isEmpty() || port == null || port < 1 || port > 65535) { call.reject("Enter a valid address"); return; }
        if (conns.size() >= MAX) { call.reject("Close a session first"); return; }
        dialer.execute(() -> {
            try {
                InetAddress to = InetAddress.getByName(host);
                boolean local = to.isSiteLocalAddress() || to.isLinkLocalAddress() || (to.getAddress().length == 16 && (to.getAddress()[0] & 0xfe) == 0xfc);
                if (local && Build.VERSION.SDK_INT >= 37 && getContext().checkSelfPermission(LAN) != PackageManager.PERMISSION_GRANTED && !call.getData().optBoolean("asked")) {
                    call.getData().put("asked", true);
                    getActivity().runOnUiThread(() -> requestPermissionForAlias("lan", call, "lanAnswer"));
                    return;
                }
                dial(call, to, port);
            } catch (Exception e) { call.reject("Could not find that address"); }
        });
    }

    @PermissionCallback
    private void lanAnswer(PluginCall call) {
        if (getPermissionState("lan") == PermissionState.GRANTED) connect(call);
        else call.reject("Allow access to devices on your network in the phone's settings to reach this address");
    }

    private void dial(PluginCall call, InetAddress to, int port) {
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress(to, port), TIMEOUT);
            s.setTcpNoDelay(true);
            s.setKeepAlive(true);
        } catch (IOException | SecurityException e) {
            try { s.close(); } catch (IOException x) { /* closed */ }
            call.reject("Could not connect. Check the address and port, and that the server is on.");
            return;
        }
        final int id = next.getAndIncrement();
        final Conn c = new Conn(s);
        conns.put(id, c);
        call.resolve(new JSObject().put("id", id));
    }

    /** Reading starts only when the page is ready to listen, so nothing is lost. */
    @PluginMethod
    public void start(PluginCall call) {
        final Integer id = call.getInt("id");
        final Conn c = id == null ? null : conns.get(id);
        if (c == null) { call.reject("closed"); return; }
        new Thread(() -> {
            byte[] buf = new byte[32768];
            try {
                InputStream in = c.socket.getInputStream();
                int n;
                while ((n = in.read(buf)) > 0) {
                    c.room.acquire();
                    notifyListeners("data", new JSObject().put("id", id).put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)));
                }
            } catch (IOException | InterruptedException e) { /* closed */ }
            conns.remove(id);
            c.close();
            notifyListeners("close", new JSObject().put("id", id));
        }, "linger-net").start();
        call.resolve();
    }

    private Conn find(PluginCall call) { Integer id = call.getInt("id"); return id == null ? null : conns.get(id); }

    @PluginMethod
    public void ack(PluginCall call) { Conn c = find(call); if (c != null) c.room.release(); call.resolve(); }

    @PluginMethod
    public void write(PluginCall call) {
        final Conn c = find(call);
        final String d = call.getString("data");
        if (c == null || d == null || d.length() > 1 << 20) { call.reject("closed"); return; }
        try {
            c.writer.execute(() -> {
                try { c.socket.getOutputStream().write(Base64.decode(d, Base64.NO_WRAP)); call.resolve(); } catch (IOException | IllegalArgumentException e) { call.reject("closed"); }
            });
        } catch (java.util.concurrent.RejectedExecutionException e) { call.reject("closed"); }
    }

    @PluginMethod
    public void close(PluginCall call) { Integer id = call.getInt("id"); Conn c = id == null ? null : conns.remove(id); if (c != null) c.close(); call.resolve(); }

    /** Opens the website's sign-in page in the phone's own browser, where passkeys work. The answer comes back as app.linger.terminal://signed-in. */
    @PluginMethod
    public void signIn(PluginCall call) {
        Uri url = Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme())) { call.reject("The Linger address must start with https://"); return; }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
            call.resolve();
        } catch (ActivityNotFoundException e) { call.reject("No browser was found on this phone"); }
    }

    /** Notifications need Firebase settings in the build; asking for them without those would crash the app. */
    @PluginMethod
    public void canNotify(PluginCall call) {
        int r = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        call.resolve(new JSObject().put("ready", r != 0));
    }

    @Override
    protected void handleOnDestroy() { for (Conn c : conns.values()) c.close(); dialer.shutdownNow(); super.handleOnDestroy(); }
}
