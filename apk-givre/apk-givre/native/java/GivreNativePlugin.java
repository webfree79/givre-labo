package fr.givre.app;

import android.annotation.SuppressLint;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.webkit.WebView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Fonctions Android dont la web app n'a pas besoin :
 *  - print : ouvre l'impression Android sur la page affichee (choisir « Enregistrer au format PDF »)
 *  - saveFile : enregistre un fichier texte dans Telechargements/Givre (sauvegardes exportees)
 *  - openUrl : ouvre une adresse dans le navigateur du telephone (mises a jour)
 */
@CapacitorPlugin(name = "GivreNative")
public class GivreNativePlugin extends Plugin {

    @PluginMethod
    public void print(PluginCall call) {
        final String title = call.getString("title", "Givre");
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                WebView wv = getBridge().getWebView();
                PrintDocumentAdapter adapter = wv.createPrintDocumentAdapter(title);
                pm.print(title, adapter, new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                call.resolve();
            } catch (Exception e) {
                call.reject("Impression impossible : " + e.getMessage());
            }
        });
    }

    @SuppressLint("NewApi") // Android 10+ verifie juste en dessous
    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name");
        String mime = call.getString("mime", "application/octet-stream");
        String text = call.getString("text");
        if (name == null || text == null) { call.reject("name et text requis"); return; }
        if (Build.VERSION.SDK_INT < 29) { call.reject("Android 10 ou plus requis"); return; }
        try {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Givre");
            ContentResolver cr = getContext().getContentResolver();
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) { call.reject("Enregistrement refuse par Android"); return; }
            try (OutputStream os = cr.openOutputStream(uri)) {
                if (os == null) { call.reject("Enregistrement impossible"); return; }
                os.write(text.getBytes(StandardCharsets.UTF_8));
            }
            JSObject ret = new JSObject();
            ret.put("where", "Téléchargements › Givre › " + name);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Enregistrement impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        // Ouvre l'adresse dans le navigateur du telephone (et non dans un onglet integre),
        // qui telecharge la mise a jour et la propose dans ses notifications.
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Adresse invalide"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Aucun navigateur : " + e.getMessage());
        }
    }
}
