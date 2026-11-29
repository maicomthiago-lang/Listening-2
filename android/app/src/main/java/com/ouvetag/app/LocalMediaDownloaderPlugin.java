package com.ouvetag.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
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

    private static String saveToDownloads(
        Context context,
        File sourceFile,
        String folderName,
        String fileName,
        String mimeType
    ) throws IOException {
        String relativeSubdir = "Listen/" + folderName;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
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
            try (InputStream in = new FileInputStream(sourceFile);
                 OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) {
                    throw new IOException("Não foi possível gravar em Downloads.");
                }
                byte[] buffer = new byte[65536];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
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
            File appDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            targetDir = new File(appDir != null ? appDir : context.getFilesDir(), relativeSubdir);
            //noinspection ResultOfMethodCallIgnored
            targetDir.mkdirs();
        }
        File targetFile = new File(targetDir, fileName);
        try (InputStream in = new FileInputStream(sourceFile);
             OutputStream out = new FileOutputStream(targetFile)) {
            byte[] buffer = new byte[65536];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
        }
        return targetFile.getAbsolutePath();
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

                String savedPath = saveToDownloads(getContext(), outputFile, folder, fileName, mimeType);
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
