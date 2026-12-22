package in.sparktac.linger;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalShellPlugin.class); // must come before super.onCreate
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
