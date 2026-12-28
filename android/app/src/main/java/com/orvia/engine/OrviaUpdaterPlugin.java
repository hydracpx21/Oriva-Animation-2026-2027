package com.orvia.engine;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "OrviaUpdater")
public class OrviaUpdaterPlugin extends Plugin {

    private static final int MAX_REDIRECTS = 5;
    private static final long MAX_APK_BYTES = 250L * 1024L * 1024L;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;
    private static final String UPDATES_SUBDIR = "updates";
    private static final String APK_MIME = "application/vnd.android.package-archive";

    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
            "github.com",
            "objects.githubusercontent.com",
            "github-releases.githubusercontent.com",
            "release-assets.githubusercontent.com"
    ));

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdownNow();
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = pm.getPackageInfo(ctx.getPackageName(), 0);
            String versionName = info.versionName != null ? info.versionName : "1.0.0";
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;

            JSObject ret = new JSObject();
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            ret.put("packageName", ctx.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Não foi possível obter a versão do aplicativo.", e);
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            allowed = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Context ctx = getContext();
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Não foi possível abrir as permissões de instalação do Android.", e);
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String rawFileName = call.getString("fileName", "ORVIA-ENGINE-update.apk");
        String expectedSha256 = call.getString("sha256", "");

        if (rawUrl == null || !isAllowedUrl(rawUrl)) {
            call.reject("Endereço de download inválido. Apenas releases oficiais do GitHub (HTTPS) são permitidas.");
            return;
        }

        String safeFileName = sanitizeApkFileName(rawFileName);
        String cleanSha = expectedSha256 != null ? expectedSha256.trim().toLowerCase(Locale.ROOT) : "";
        if (!cleanSha.isEmpty() && !cleanSha.matches("[a-f0-9]{64}")) {
            call.reject("Checksum SHA-256 inválido informado para o APK.");
            return;
        }

        executor.execute(() -> {
            File targetFile = null;
            File tempFile = null;
            HttpURLConnection conn = null;
            try {
                File updatesDir = getUpdatesDir();
                cleanupOldApks(updatesDir, null);

                targetFile = resolveConfinedFile(updatesDir, safeFileName);
                tempFile = resolveConfinedFile(updatesDir, safeFileName + ".part");
                if (tempFile.exists() && !tempFile.delete()) {
                    throw new IOException("Não foi possível preparar o arquivo temporário.");
                }

                emitProgress(0, 0, -1, "connecting");
                conn = openValidatedConnection(rawUrl);

                long totalBytes = parseContentLength(conn);
                if (totalBytes > MAX_APK_BYTES) {
                    throw new IOException("Arquivo APK excede o limite máximo permitido.");
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long downloaded = 0L;
                int lastPercent = -1;
                long lastEmitMs = 0L;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tempFile)) {
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        downloaded += read;
                        if (downloaded > MAX_APK_BYTES) {
                            throw new IOException("Download interrompido: arquivo excede o limite permitido.");
                        }
                        out.write(buffer, 0, read);
                        digest.update(buffer, 0, read);

                        long now = System.currentTimeMillis();
                        int pct = totalBytes > 0
                                ? (int) Math.min(100L, Math.round((downloaded * 100.0) / totalBytes))
                                : -1;
                        if (pct != lastPercent || now - lastEmitMs >= 150L) {
                            lastPercent = pct;
                            lastEmitMs = now;
                            emitProgress(Math.max(pct, 0), downloaded, totalBytes, "downloading");
                        }
                    }
                    out.flush();
                }

                emitProgress(100, downloaded, totalBytes > 0 ? totalBytes : downloaded, "verifying");

                if (!hasZipMagicHeader(tempFile)) {
                    throw new IOException("O arquivo baixado não é um pacote APK válido.");
                }

                String actualSha = bytesToHex(digest.digest());
                if (!cleanSha.isEmpty() && !actualSha.equalsIgnoreCase(cleanSha)) {
                    throw new IOException("Falha na verificação de integridade (SHA-256 divergente).");
                }

                if (targetFile.exists() && !targetFile.delete()) {
                    throw new IOException("Não foi possível substituir o instalador anterior.");
                }
                if (!tempFile.renameTo(targetFile)) {
                    throw new IOException("Não foi possível finalizar o arquivo APK baixado.");
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        && !getContext().getPackageManager().canRequestPackageInstalls()) {
                    JSObject ret = new JSObject();
                    ret.put("status", "permission_required");
                    ret.put("fileName", safeFileName);
                    ret.put("sha256", actualSha);
                    ret.put("size", downloaded);
                    call.resolve(ret);
                    return;
                }

                launchInstallerIntent(targetFile);
                JSObject ret = new JSObject();
                ret.put("status", "installer_opened");
                ret.put("fileName", safeFileName);
                ret.put("sha256", actualSha);
                ret.put("size", downloaded);
                call.resolve(ret);
            } catch (Exception e) {
                if (tempFile != null && tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }
                call.reject(e.getMessage() != null ? e.getMessage() : "Falha ao baixar a atualização.", e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        String rawFileName = call.getString("fileName", "ORVIA-ENGINE-update.apk");
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !getContext().getPackageManager().canRequestPackageInstalls()) {
                JSObject ret = new JSObject();
                ret.put("status", "permission_required");
                call.resolve(ret);
                return;
            }

            File updatesDir = getUpdatesDir();
            String safeFileName = sanitizeApkFileName(rawFileName);
            File apkFile = resolveConfinedFile(updatesDir, safeFileName);
            if (!apkFile.exists() || !hasZipMagicHeader(apkFile)) {
                call.reject("APK baixado não encontrado ou inválido. Baixe a atualização novamente.");
                return;
            }

            launchInstallerIntent(apkFile);
            JSObject ret = new JSObject();
            ret.put("status", "installer_opened");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Não foi possível abrir o instalador Android.", e);
        }
    }

    private void emitProgress(int percent, long downloadedBytes, long totalBytes, String phase) {
        JSObject data = new JSObject();
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        data.put("phase", phase);
        notifyListeners("downloadProgress", data);
    }

    private void launchInstallerIntent(File apkFile) {
        Context ctx = getContext();
        Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(apkUri, APK_MIME);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private HttpURLConnection openValidatedConnection(String startUrl) throws IOException {
        String current = startUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isAllowedUrl(current)) {
                throw new IOException("Redirecionamento bloqueado: domínio fora do GitHub Releases.");
            }
            URL url = new URL(current);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("User-Agent", "ORVIA-ENGINE-Android-Updater");
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream");
            conn.connect();

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("Redirecionamento inválido do servidor de download.");
                }
                URL next = new URL(url, location.trim());
                current = next.toString();
                continue;
            }

            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("Servidor retornou HTTP " + code + " ao baixar o APK.");
            }
            return conn;
        }
        throw new IOException("Muitos redirecionamentos ao baixar o APK.");
    }

    private long parseContentLength(HttpURLConnection conn) {
        String header = conn.getHeaderField("Content-Length");
        if (header != null && !header.trim().isEmpty()) {
            try {
                long parsed = Long.parseLong(header.trim());
                if (parsed >= 0L) return parsed;
            } catch (NumberFormatException ignored) {
                // Fall back to getContentLength()
            }
        }
        return conn.getContentLength();
    }

    private boolean isAllowedUrl(String rawUrl) {
        try {
            URL url = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
            String host = url.getHost();
            return host != null && ALLOWED_HOSTS.contains(host.toLowerCase(Locale.ROOT));
        } catch (Exception e) {
            return false;
        }
    }

    private File getUpdatesDir() throws IOException {
        File dir = new File(getContext().getCacheDir(), UPDATES_SUBDIR);
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("Não foi possível criar pasta de atualização no dispositivo.");
        }
        return dir;
    }

    private File resolveConfinedFile(File baseDir, String fileName) throws IOException {
        String basePath = baseDir.getCanonicalPath() + File.separator;
        File candidate = new File(baseDir, fileName);
        String resolvedPath = candidate.getCanonicalPath();
        if (!resolvedPath.startsWith(basePath)) {
            throw new IOException("Nome de arquivo de atualização inválido.");
        }
        return candidate;
    }

    private String sanitizeApkFileName(String raw) {
        String base = raw == null ? "" : new File(raw).getName();
        String cleaned = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (cleaned.isEmpty() || !cleaned.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            return "ORVIA-ENGINE-update.apk";
        }
        return cleaned;
    }

    private void cleanupOldApks(File dir, String keepName) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && (keepName == null || !f.getName().equals(keepName))) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    private boolean hasZipMagicHeader(File file) {
        if (file.length() < 4) return false;
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] header = new byte[4];
            if (in.read(header) != 4) return false;
            return header[0] == 0x50 && header[1] == 0x4B && header[2] == 0x03 && header[3] == 0x04;
        } catch (IOException e) {
            return false;
        }
    }

    private String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }
}
