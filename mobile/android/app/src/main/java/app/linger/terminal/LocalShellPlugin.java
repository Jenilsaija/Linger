package app.linger.terminal;

import android.os.ParcelFileDescriptor;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** Android's built-in shell. The page cannot choose the program, its arguments or its environment. */
@CapacitorPlugin(name = "LocalShell")
public class LocalShellPlugin extends Plugin {

    static { System.loadLibrary("lingerpty"); }

    private static native int[] spawn(String home, int cols, int rows);
    private static native void winsize(int fd, int cols, int rows);
    private static native int waitFor(int pid);

    private static final int MAX = 4;

    private static final class Shell {
        final ParcelFileDescriptor fd;
        final int pid;
        final FileOutputStream out;
        final ExecutorService writer = Executors.newSingleThreadExecutor(); // keeps input in order, off the main thread
        boolean done = false; // guarded by this: the pid must not be signalled after it was collected

        Shell(int fd, int pid) {
            this.fd = ParcelFileDescriptor.adoptFd(fd);
            this.pid = pid;
            this.out = new FileOutputStream(this.fd.getFileDescriptor());
        }

        synchronized void kill() { if (!done) android.os.Process.sendSignal(pid, 1 /* SIGHUP */); }
        synchronized void resize(int cols, int rows) { if (!done) winsize(fd.getFd(), cols, rows); }
    }

    private final Map<Integer, Shell> shells = new ConcurrentHashMap<>();
    private final AtomicInteger next = new AtomicInteger(1);

    private static int bound(Integer v, int fallback, int max) { return v == null ? fallback : Math.max(2, Math.min(max, v)); }

    @PluginMethod
    public void open(PluginCall call) {
        if (shells.size() >= MAX) { call.reject("Close a local shell first"); return; }
        int[] r = spawn(getContext().getFilesDir().getAbsolutePath(), bound(call.getInt("cols"), 80, 500), bound(call.getInt("rows"), 24, 300));
        if (r == null) { call.reject("Could not start the shell"); return; }
        final int id = next.getAndIncrement();
        final Shell s = new Shell(r[0], r[1]);
        shells.put(id, s);
        new Thread(() -> pump(id, s), "linger-shell").start();
        call.resolve(new JSObject().put("id", id));
    }

    private void pump(int id, Shell s) {
        byte[] buf = new byte[16384];
        try (FileInputStream in = new FileInputStream(s.fd.getFileDescriptor())) {
            int n;
            while ((n = in.read(buf)) > 0) notifyListeners("data", new JSObject().put("id", id).put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)));
        } catch (IOException e) { /* the shell closed its terminal: normal end */ }
        s.kill();
        int code = waitFor(s.pid);
        synchronized (s) { s.done = true; }
        shells.remove(id);
        s.writer.shutdownNow();
        try { s.fd.close(); } catch (IOException e) { /* already closed */ }
        notifyListeners("exit", new JSObject().put("id", id).put("code", code));
    }

    private Shell find(PluginCall call) { Integer id = call.getInt("id"); return id == null ? null : shells.get(id); }

    @PluginMethod
    public void write(PluginCall call) {
        Shell s = find(call);
        String d = call.getString("data");
        if (s != null && d != null && d.length() <= 1 << 20) {
            final byte[] b = d.getBytes(StandardCharsets.UTF_8);
            try { s.writer.execute(() -> { try { s.out.write(b); } catch (IOException e) { /* ended */ } }); } catch (java.util.concurrent.RejectedExecutionException e) { /* ended */ }
        }
        call.resolve();
    }

    @PluginMethod
    public void resize(PluginCall call) {
        Shell s = find(call);
        if (s != null) s.resize(bound(call.getInt("cols"), 80, 500), bound(call.getInt("rows"), 24, 300));
        call.resolve();
    }

    @PluginMethod
    public void kill(PluginCall call) { Shell s = find(call); if (s != null) s.kill(); call.resolve(); }

    @Override
    protected void handleOnDestroy() { for (Shell s : shells.values()) s.kill(); super.handleOnDestroy(); }
}
