package fr.givre.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Les plugins propres a Givre doivent etre enregistres avant le demarrage du pont Capacitor.
        registerPlugin(TokenVaultPlugin.class);
        registerPlugin(GivreNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
