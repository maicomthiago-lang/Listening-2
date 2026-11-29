package com.ouvetag.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import kotlin.Unit;

@CapacitorPlugin(name = "LocalMediaDownloader")
public class LocalMediaDownloaderPlugin extends Plugin {
    private static final String PREFS_NAME = "listen_local_downloader";
    private static final String KEY_BASE_TREE_URI = "base_tree_uri";
    private static final Object INIT_LOCK = new Object();
    private static volatile boolean initialized = false;
    private static volatile boolean updatedOnce = false;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private void ensureInitialized(Context context) throws Exception {
        synchronized (INIT_LOCK) {
            Context appContext = context.getApplicationContext();
            if (!initialized) {
                YoutubeDL.getInstance().init(appContext);
                FFmpeg.getInstance().init(appContext);
                initialized = true;
            }
            if (!updatedOnce) {
                try {
                    YoutubeDL.getInstance().updateYoutubeDL(appContext, YoutubeDL.UpdateChannel._STABLE.INSTANCE);
                } catch (Exception ignored) {
                    // Continue with bundled yt-dlp if offline or update fails.
                }
                updatedOnce = true;
            }
        }
    }

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private Uri getSavedBaseTreeUri() {
        String raw = getPrefs().getString(KEY_BASE_TREE_URI, null);
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        Uri uri = Uri.parse(raw);
        DocumentFile doc = DocumentFile.fromTreeUri(getContext(), uri);
        if (doc != null && doc.exists() && doc.canWrite()) {
            return uri;
        }
        return null;
    }

    private String formatTreeLabel(Uri treeUri) {
        if (treeUri == null) {
            return "";
        }
        DocumentFile doc = DocumentFile.fromTreeUri(getContext(), treeUri);
        if (doc != null && doc.getName() != null && !doc.getName().trim().isEmpty()) {
            return doc.getName().trim();
        }
        String last = treeUri.getLastPathSegment();
        return last != null ? last : treeUri.toString();
    }

    private static String sanitizeName(String value, String fallback) {
        if (value == null) {
            return fallback;
        }
        String cleaned = value.trim()
            .replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_")
            .replaceAll("\\.+$", "")
            .trim();
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            return fallback;
        }
        return cleaned;
    }

    private static File pickLargestMediaFile(File dir, boolean isAudio) {
        File[] files = dir.listFiles();
        if (files == null || files.length == 0) {
            return null;
        }
        Set<String> allowed = isAudio
            ? new HashSet<>(Arrays.asList(".mp3", ".m4a", ".webm", ".opus", ".ogg"))
            : new HashSet<>(Arrays.asList(".mp4", ".mkv", ".webm"));

        File best = null;
        for (File file : files) {
            if (!file.isFile()) {
                continue;
            }
            String lower = file.getName().toLowerCase(Locale.ROOT);
            int dot = lower.lastIndexOf('.');
            String ext = dot >= 0 ? lower.substring(dot) : "";
            if (!allowed.contains(ext)) {
                continue;
            }
            if (best == null || file.length() > best.length()) {
                best = file;
            }
        }
        return best;
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) {
            return;
        }
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }

    private static void copyStream(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[65536];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        out.flush();
    }

    private DocumentFile ensureSubDirectory(DocumentFile parent, String childName) throws IOException {
        if (childName == null || childName.trim().isEmpty()) {
            return parent;
        }
        String safe = sanitizeName(childName, "Listen");
        DocumentFile existing = parent.findFile(safe);
        if (existing != null && existing.isDirectory()) {
            return existing;
        }
        DocumentFile created = parent.createDirectory(safe);
        if (created == null) {
            throw new IOException("Não foi possível criar a pasta " + safe + ".");
        }
        return created;
    }

    private String saveStreamToTree(
        Uri treeUri,
        String subfolder,
        String fileName,
        String mimeType,
        InputStream source
    ) throws IOException {
        DocumentFile root = DocumentFile.fromTreeUri(getContext(), treeUri);
        if (root == null || !root.canWrite()) {
            throw new IOException("Sem permissão de escrita na pasta selecionada.");
        }
        DocumentFile targetDir = root;
        if (subfolder != null && !subfolder.trim().isEmpty()) {
            for (String segment : subfolder.split("/")) {
                if (!segment.trim().isEmpty()) {
                    targetDir = ensureSubDirectory(targetDir, segment);
                }
            }
        }
        DocumentFile existing = targetDir.findFile(fileName);
        if (existing != null && existing.isFile()) {
            existing.delete();
        }
        DocumentFile created = targetDir.createFile(mimeType, fileName);
        if (created == null) {
            throw new IOException("Não foi possível criar " + fileName + " na pasta selecionada.");
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(created.getUri(), "w")) {
            if (out == null) {
                throw new IOException("Não foi possível gravar em " + fileName + ".");
            }
            copyStream(source, out);
        }
        String baseLabel = formatTreeLabel(treeUri);
        String suffix = (subfolder != null && !subfolder.trim().isEmpty()) ? (subfolder + "/" + fileName) : fileName;
        return baseLabel + "/" + suffix;
    }

    private String saveStreamToDownloads(
        String subfolder,
        String fileName,
        String mimeType,
        InputStream source
    ) throws IOException {
        String relativeSubdir = (subfolder != null && !subfolder.trim().isEmpty())
            ? ("Listen/" + subfolder)
            : "Listen";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
            values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
            values.put(
                MediaStore.Downloads.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + "/" + relativeSubdir
            );
            values.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("Não foi possível criar arquivo em Downloads.");
            }
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) {
                    throw new IOException("Não foi possível gravar em Downloads.");
                }
                copyStream(source, out);
            } catch (IOException ex) {
                resolver.delete(uri, null, null);
                throw ex;
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
            return "Downloads/" + relativeSubdir + "/" + fileName;
        }

        File baseDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File targetDir = new File(baseDir, relativeSubdir);
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            File appDir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            targetDir = new File(appDir != null ? appDir : getContext().getFilesDir(), relativeSubdir);
            //noinspection ResultOfMethodCallIgnored
            targetDir.mkdirs();
        }
        File targetFile = new File(targetDir, fileName);
        try (OutputStream out = new FileOutputStream(targetFile)) {
            copyStream(source, out);
        }
        return targetFile.getAbsolutePath();
    }

    private String saveInputStream(String subfolder, String fileName, String mimeType, InputStream source)
        throws IOException {
        Uri treeUri = getSavedBaseTreeUri();
        if (treeUri != null) {
            return saveStreamToTree(treeUri, subfolder, fileName, mimeType, source);
        }
        return saveStreamToDownloads(subfolder, fileName, mimeType, source);
    }

    @PluginMethod
    public void getBaseDirectory(PluginCall call) {
        Uri treeUri = getSavedBaseTreeUri();
        JSObject result = new JSObject();
        result.put("configured", treeUri != null);
        result.put("uri", treeUri != null ? treeUri.toString() : null);
        result.put("label", treeUri != null ? formatTreeLabel(treeUri) : null);
        call.resolve(result);
    }

    @PluginMethod
    public void clearBaseDirectory(PluginCall call) {
        getPrefs().edit().remove(KEY_BASE_TREE_URI).apply();
        JSObject result = new JSObject();
        result.put("cleared", true);
        call.resolve(result);
    }

    @PluginMethod
    public void pickBaseDirectory(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onBaseDirectoryPicked");
    }

    @ActivityCallback
    private void onBaseDirectoryPicked(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject canceled = new JSObject();
            canceled.put("canceled", true);
            call.resolve(canceled);
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("Nenhuma pasta foi selecionada.");
            return;
        }
        try {
            int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
        } catch (SecurityException ignored) {
            // Some document providers grant temporary permissions; still try saving.
        }
        getPrefs().edit().putString(KEY_BASE_TREE_URI, treeUri.toString()).apply();

        JSObject out = new JSObject();
        out.put("canceled", false);
        out.put("uri", treeUri.toString());
        out.put("label", formatTreeLabel(treeUri));
        call.resolve(out);
    }

    @PluginMethod
    public void saveTextFile(PluginCall call) {
        String rawName = call.getString("fileName", "lista_identificacoes.txt");
        String content = call.getString("content", "");
        String rawFolder = call.getString("folder", "");
        String safeName = sanitizeName(rawName, "lista_identificacoes.txt");
        String subfolder = rawFolder != null ? rawFolder.trim() : "";

        executor.execute(() -> {
            try (InputStream in = new ByteArrayInputStream(content.getBytes(StandardCharsets.UTF_8))) {
                String savedPath = saveInputStream(subfolder, safeName, "text/plain", in);
                JSObject result = new JSObject();
                result.put("path", savedPath);
                result.put("fileName", safeName);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("Falha ao salvar arquivo de texto: " + ex.getMessage(), ex);
            }
        });
    }

    @PluginMethod
    public void openFolder(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível.");
            return;
        }
        Uri treeUri = getSavedBaseTreeUri();
        try {
            if (treeUri != null) {
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(
                    treeUri,
                    DocumentsContract.getTreeDocumentId(treeUri)
                );
                Intent openTree = new Intent(Intent.ACTION_VIEW);
                openTree.setDataAndType(docUri, DocumentsContract.Document.MIME_TYPE_DIR);
                openTree.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                if (openTree.resolveActivity(activity.getPackageManager()) != null) {
                    activity.startActivity(openTree);
                    JSObject ok = new JSObject();
                    ok.put("opened", true);
                    ok.put("label", formatTreeLabel(treeUri));
                    call.resolve(ok);
                    return;
                }
            }

            Intent downloadsIntent = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            downloadsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(downloadsIntent);
            JSObject ok = new JSObject();
            ok.put("opened", true);
            ok.put("label", "Downloads/Listen");
            call.resolve(ok);
        } catch (Exception ex) {
            call.reject("Não foi possível abrir o gerenciador de arquivos: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        String title = call.getString("title", "").trim();
        String artist = call.getString("artist", "").trim();
        String kind = call.getString("kind", "video").trim().toLowerCase(Locale.ROOT);
        int quality = call.getInt("quality", 2160);
        String folder = sanitizeName(call.getString("folder", "Downloads"), "Downloads");

        String target;
        if (!rawUrl.isEmpty() && rawUrl.startsWith("https://")) {
            target = rawUrl;
        } else {
            String query = (artist + " " + title).trim();
            if (query.isEmpty()) {
                call.reject("Informe uma URL do YouTube ou o título da música.");
                return;
            }
            target = "ytsearch1:" + query;
        }

        boolean isAudio = "audio".equals(kind);
        int height = (quality == 720 || quality == 1080 || quality == 1440 || quality == 2160)
            ? quality
            : 2160;

        executor.execute(() -> {
            File tempDir = new File(getContext().getCacheDir(), "listen-dl-" + UUID.randomUUID());
            try {
                ensureInitialized(getContext());
                if (!tempDir.exists() && !tempDir.mkdirs()) {
                    throw new IOException("Falha ao criar pasta temporária de download.");
                }

                YoutubeDLRequest request = new YoutubeDLRequest(target);
                request.addOption("--no-playlist");
                request.addOption("--retries", "2");
                request.addOption("--fragment-retries", "2");
                request.addOption("--socket-timeout", "30");
                request.addOption("-o", new File(tempDir, "%(title).120B.%(ext)s").getAbsolutePath());

                if (isAudio) {
                    request.addOption("-f", "bestaudio/best");
                    request.addOption("-x");
                    request.addOption("--audio-format", "mp3");
                    request.addOption("--audio-quality", "192K");
                } else {
                    String format =
                        "bv*[height<=" + height + "][ext=mp4]+ba[ext=m4a]/"
                        + "b[height<=" + height + "][ext=mp4]/"
                        + "bv*[height<=" + height + "]+ba/"
                        + "b[height<=" + height + "]/b";
                    request.addOption("-f", format);
                    request.addOption("-S", "res,vcodec:avc,acodec:m4a");
                    request.addOption("--merge-output-format", "mp4");
                }

                final int[] lastPercent = { -10 };
                YoutubeDL.getInstance().execute(request, null, (progress, etaInSeconds, line) -> {
                    int pct = Math.max(0, Math.min(100, Math.round(progress)));
                    if (pct >= lastPercent[0] + 10 || pct == 100) {
                        lastPercent[0] = pct;
                        JSObject event = new JSObject();
                        event.put("percent", pct);
                        event.put("etaSeconds", etaInSeconds);
                        notifyListeners("downloadProgress", event);
                    }
                    return Unit.INSTANCE;
                });

                File outputFile = pickLargestMediaFile(tempDir, isAudio);
                if (outputFile == null || outputFile.length() == 0) {
                    throw new IOException("Nenhum arquivo de mídia foi gerado pelo yt-dlp.");
                }

                String fileName = sanitizeName(outputFile.getName(), isAudio ? "listen.mp3" : "listen.mp4");
                String lower = fileName.toLowerCase(Locale.ROOT);
                String mimeType = isAudio
                    ? (lower.endsWith(".m4a") ? "audio/mp4" : "audio/mpeg")
                    : "video/mp4";

                String savedPath;
                try (InputStream in = new FileInputStream(outputFile)) {
                    savedPath = saveInputStream(folder, fileName, mimeType, in);
                }
                JSObject result = new JSObject();
                result.put("path", savedPath);
                result.put("fileName", fileName);
                result.put("mimeType", mimeType);
                result.put("sizeBytes", outputFile.length());
                call.resolve(result);
            } catch (Exception ex) {
                String message = ex.getMessage();
                call.reject(
                    (message != null && !message.trim().isEmpty())
                        ? "Falha no download local: " + message.trim()
                        : "Falha ao baixar mídia no dispositivo.",
                    ex
                );
            } finally {
                deleteRecursive(tempDir);
            }
        });
    }
}
