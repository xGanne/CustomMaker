package io.github.xganne.custommaker;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Salva um PNG na galeria, em Imagens/CustomMaker (web/src/ui/native.ts).
 *
 * Do Android 10 em diante o app grava as próprias imagens sem pedir permissão. Do 7 ao 9
 * é preciso a permissão de armazenamento, pedida no primeiro uso.
 */
@CapacitorPlugin(
    name = "Gallery",
    permissions = @Permission(alias = GalleryPlugin.STORAGE, strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
)
public class GalleryPlugin extends Plugin {

    static final String STORAGE = "storage";
    private static final String FOLDER = "CustomMaker";

    /** Recebe `name` (com .png) e `data` (base64). */
    @PluginMethod
    public void save(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState(STORAGE) != PermissionState.GRANTED) {
            requestPermissionForAlias(STORAGE, call, "afterPermission");
            return;
        }
        write(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState(STORAGE) == PermissionState.GRANTED) write(call);
        else call.reject("sem permissão para gravar na galeria");
    }

    private void write(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null) {
            call.reject("faltou o nome ou a imagem");
            return;
        }
        name = new File(name).getName(); // só o nome: nada de pastas
        try {
            byte[] png = Base64.decode(data, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, name); // repetido: o Android numera
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + FOLDER);
                values.put(MediaStore.Images.Media.IS_PENDING, 1); // invisível até terminar de gravar
                Uri image = resolver.insert(
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    values
                );
                if (image == null) throw new IOException("o Android não criou o arquivo");
                try {
                    try (OutputStream out = resolver.openOutputStream(image)) {
                        if (out == null) throw new IOException("o Android não abriu o arquivo");
                        out.write(png);
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Images.Media.IS_PENDING, 0);
                    resolver.update(image, done, null, null);
                } catch (IOException | RuntimeException error) {
                    resolver.delete(image, null, null); // não deixa uma imagem pela metade
                    throw error;
                }
            } else {
                writeLegacy(name, png);
            }
            call.resolve();
        } catch (IOException | RuntimeException error) {
            call.reject(error.getMessage() == null ? "falha ao gravar" : error.getMessage());
        }
    }

    /** Android 7 a 9: grava o arquivo direto e avisa a galeria. */
    private void writeLegacy(String name, byte[] png) throws IOException {
        File folder = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), FOLDER);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("não deu para criar a pasta " + FOLDER);
        String base = name.replaceFirst("\\.png$", "");
        File file = new File(folder, name);
        for (int i = 1; file.exists(); i++) file = new File(folder, base + " (" + i + ").png");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(png);
        } catch (IOException error) {
            file.delete();
            throw error;
        }
        MediaScannerConnection.scanFile(getContext(), new String[] { file.getPath() }, new String[] { "image/png" }, null);
    }
}
