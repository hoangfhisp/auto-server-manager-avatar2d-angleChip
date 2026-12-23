import javax.microedition.midlet.MIDlet;
import org.microemu.MIDletBridge;

/**
 * AvatarHeadlessLauncher
 * 
 * Chương trình khởi chạy và giám sát tự động Headless MicroEmulator cho Avatar.
 * Toàn bộ logic giao tiếp và thích ứng với các bản mod (Mod Up Xu, Mod Fish)
 * được ủy quyền xử lý qua lớp trung gian AvatarModAdapter.
 */
public class AvatarHeadlessLauncher {

    private static volatile boolean hasPermanentError = false;
    private static volatile long lastLoginAttemptTime = 0;
    private static volatile String activeJarPath = "";

    private static void handleStdinCommand(String cmdLine, String[] persistentAutoHolder, boolean[] isCurrentlyOnlineHolder) {
        if (cmdLine == null) return;
        cmdLine = cmdLine.trim();
        if (cmdLine.isEmpty()) return;

        if (cmdLine.startsWith("SETUP ")) {
            String[] parts = cmdLine.split("\\s+");
            int targetCoins = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
            int upDays = parts.length > 2 ? Integer.parseInt(parts[2]) : 0;
            AvatarModAdapter.applyUpThueSetup(targetCoins, upDays);
        } else if (cmdLine.startsWith("FARM_SETTINGS ")) {
            String jsonStr = cmdLine.substring(14).trim();
            AvatarModAdapter.applyFarmSetup(jsonStr);
        } else if (cmdLine.startsWith("DIAMOND_SETTINGS ")) {
            String jsonStr = cmdLine.substring(17).trim();
            AvatarModAdapter.applyDiamondSetup(jsonStr);
        } else if (cmdLine.startsWith("FISH_SETTINGS ")) {
            String jsonStr = cmdLine.substring(14).trim();
            AvatarModAdapter.applyFishSetup(jsonStr);
        } else if (cmdLine.startsWith("SELL_ORE_SETTINGS ") || cmdLine.startsWith("STONE_SETTINGS ")) {
            String jsonStr = cmdLine.substring(cmdLine.indexOf(' ') + 1).trim();
            AvatarModAdapter.applySellOreSetup(jsonStr);
        } else if (cmdLine.startsWith("START_AUTO")) {
            String[] parts = cmdLine.split("\\s+");
            String autoType = parts.length > 1 ? parts[1] : "farm";
            if (autoType != null && !autoType.trim().isEmpty()) {
                persistentAutoHolder[0] = autoType.trim();
            }
            if (isCurrentlyOnlineHolder[0]) {
                AvatarModAdapter.startAuto(autoType);
            } else {
                String friendly = AvatarModAdapter.getAutoFriendlyName(autoType);
                System.out.println("⏳ [CHỜ VÀO GAME]: Đã ghi nhớ [" + friendly
                        + "], bot sẽ tự động kích hoạt ngay khi vào game!");
                System.out.println(
                        "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"pending\",\"autoType\":\""
                                + autoType + "\",\"message\":\"Đang chờ vào game để chạy " + friendly
                                + "...\"}");
            }
        } else if (cmdLine.startsWith("STOP_AUTO")) {
            String[] parts = cmdLine.split("\\s+");
            String targetType = parts.length > 1 ? parts[1] : null;
            if (targetType == null || "all".equalsIgnoreCase(targetType)
                    || targetType.equalsIgnoreCase(persistentAutoHolder[0])) {
                persistentAutoHolder[0] = null;
            }
            AvatarModAdapter.stopAuto(targetType);
        } else if (cmdLine.equals("RESET_DATA") || cmdLine.equals("RESET")) {
            AvatarModAdapter.resetUpThueData();
        }
    }

    private static void pollStdinCommands(java.io.ByteArrayOutputStream lineBuf, String[] persistentAutoHolder, boolean[] isCurrentlyOnlineHolder) {
        try {
            java.io.InputStream in = System.in;
            if (in == null) return;
            while (in.available() > 0) {
                int b = in.read();
                if (b == -1) break;
                if (b == '\n') {
                    String line = new String(lineBuf.toByteArray(), "UTF-8");
                    lineBuf.reset();
                    handleStdinCommand(line, persistentAutoHolder, isCurrentlyOnlineHolder);
                } else if (b != '\r') {
                    lineBuf.write(b);
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private static void sleepWithCommandPoll(long totalMs, java.io.ByteArrayOutputStream lineBuf, String[] persistentAutoHolder, boolean[] isCurrentlyOnlineHolder) throws InterruptedException {
        long deadline = System.currentTimeMillis() + totalMs;
        while (true) {
            pollStdinCommands(lineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
            long remaining = deadline - System.currentTimeMillis();
            if (remaining <= 0) break;
            Thread.sleep(Math.min(200L, remaining));
        }
        pollStdinCommands(lineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
    }

    public static void waitBeforeReconnect(long millis) {
        long deadline = System.currentTimeMillis() + millis;
        while (System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(500);
            } catch (InterruptedException ignored) {
                break;
            }
        }
    }

    public static boolean checkAndRestoreGameJar(String jarPath) {
        if (jarPath == null || jarPath.trim().isEmpty())
            jarPath = activeJarPath;
        if (jarPath == null || jarPath.trim().isEmpty())
            jarPath = "avatar_upxu_build34.jar";

        try {
            java.io.File targetFile = new java.io.File(jarPath);
            if (targetFile.exists() && targetFile.length() > 200000L) {
                System.out.println("✅ [KIỂM TRA FILE JAR]: File game [" + targetFile.getName()
                        + "] tồn tại nguyên vẹn (" + (targetFile.length() / 1024) + " KB).");
                return true;
            }

            System.err.println("⚠️ [CẢNH BÁO MẤT/LỖI FILE]: File game [" + jarPath
                    + "] không tồn tại hoặc bị hỏng. Đang tự động nạp lại từ bản gốc...");
            java.io.File parentDir = targetFile.getParentFile() != null ? targetFile.getParentFile()
                    : new java.io.File(".");
            String[] fallbackJars = new String[] { "avatar_upxu_build34.jar", "avatar_fish_build40.jar" };

            for (String fb : fallbackJars) {
                java.io.File fbFile = new java.io.File(parentDir, fb);
                if (!fbFile.exists())
                    fbFile = new java.io.File(fb);

                if (fbFile.exists() && fbFile.length() > 200000L
                        && !fbFile.getAbsolutePath().equalsIgnoreCase(targetFile.getAbsolutePath())) {
                    java.nio.file.Files.copy(fbFile.toPath(), targetFile.toPath(),
                            java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                    System.out.println("✅ [NẠP LẠI THÀNH CÔNG]: Đã tự động khôi phục và nạp lại file ["
                            + targetFile.getName() + "] từ [" + fbFile.getName() + "]!");
                    return true;
                }
            }
        } catch (Throwable t) {
            System.err.println("❌ [LỖI NẠP FILE JAR]: " + t.getMessage());
        }
        return false;
    }

    public static void setupProxyAuthenticator() {
        try {
            final String socksHost = System.getProperty("socksProxyHost");
            final String socksPort = System.getProperty("socksProxyPort");
            final String httpHost = System.getProperty("http.proxyHost");
            final String httpPort = System.getProperty("http.proxyPort");

            final String avatarHost = System.getProperty("avatar.proxyHost");
            final String avatarPort = System.getProperty("avatar.proxyPort");
            final String avatarType = System.getProperty("avatar.proxyType");

            final String socksUser = System.getProperty("java.net.socks.username");
            final String socksPass = System.getProperty("java.net.socks.password");
            final String httpUser = System.getProperty("http.proxyUser");
            final String httpPass = System.getProperty("http.proxyPassword");

            final String avatarUser = System.getProperty("avatar.proxyUser");
            final String avatarPass = System.getProperty("avatar.proxyPass");

            final String finalUser = (avatarUser != null && !avatarUser.isEmpty()) ? avatarUser
                    : ((socksUser != null && !socksUser.isEmpty()) ? socksUser : httpUser);
            final String finalPass = (avatarPass != null && !avatarPass.isEmpty()) ? avatarPass
                    : ((socksPass != null && !socksPass.isEmpty()) ? socksPass : httpPass);

            String proxyHost = (avatarHost != null && !avatarHost.isEmpty()) ? avatarHost
                    : ((socksHost != null && !socksHost.isEmpty()) ? socksHost : httpHost);
            String proxyPort = (avatarPort != null && !avatarPort.isEmpty()) ? avatarPort
                    : ((socksPort != null && !socksPort.isEmpty()) ? socksPort : httpPort);

            if (proxyHost != null && !proxyHost.isEmpty()) {
                int pPort = 1080;
                try {
                    pPort = Integer.parseInt(proxyPort);
                } catch (Exception ignored) {
                }
                String typeStr = (avatarType != null && !avatarType.isEmpty()) ? avatarType.toUpperCase() : "SOCKS";
                String nonProxyHosts = "angelchip.net|*.angelchip.net";

                // 1. Áp dụng các thuộc tính JVM chuẩn của AngelChip Emulator
                System.setProperty("java.net.useSystemProxies", "true");
                System.setProperty("http.nonProxyHosts", nonProxyHosts);
                System.setProperty("https.nonProxyHosts", nonProxyHosts);
                System.setProperty("socksProxyHost", proxyHost);
                System.setProperty("socksProxyPort", String.valueOf(pPort));

                // 2. Ghi trực tiếp cấu hình vào Config của bản giả lập MicroEmulator
                // (angelchip_config2.xml)
                try {
                    org.microemu.app.Config.setProxy(true, proxyHost, pPort, finalUser != null ? finalUser : "",
                            finalPass != null ? finalPass : "", nonProxyHosts);
                } catch (Throwable t) {
                }

                // 3. Khởi tạo Authenticator
                if (finalUser != null && !finalUser.isEmpty()) {
                    System.setProperty("java.net.socks.username", finalUser);
                    System.setProperty("java.net.socks.password", finalPass != null ? finalPass : "");

                    boolean akSuccess = false;
                    try {
                        Class<?> akCls = Class.forName("ak");
                        java.lang.reflect.Constructor<?> ctor = akCls.getConstructor(String[].class);
                        String[] proxyArr = new String[] { proxyHost, String.valueOf(pPort), finalUser,
                                finalPass != null ? finalPass : "", nonProxyHosts, "true" };
                        java.net.Authenticator.setDefault((java.net.Authenticator) ctor.newInstance((Object) proxyArr));
                        akSuccess = true;
                    } catch (Throwable t) {
                        // Fallback
                    }

                    if (!akSuccess) {
                        java.net.Authenticator.setDefault(new java.net.Authenticator() {
                            @Override
                            protected java.net.PasswordAuthentication getPasswordAuthentication() {
                                return new java.net.PasswordAuthentication(finalUser,
                                        (finalPass != null ? finalPass : "").toCharArray());
                            }
                        });
                    }
                }
            }
        } catch (Throwable t) {
            System.err.println("⚠️ [PROXY AUTH ERR]: " + t.getMessage());
        }
    }

    private static String getGoalPrefix(AvatarModAdapter.PlayerStats s) {
        if (s != null && "days".equals(s.targetReachedReason)) {
            return "⌛ [HẾT HẠN NGÀY UP]";
        }
        return "🏆 [HOÀN THÀNH MỤC TIÊU]";
    }

    private static final long TEMP_LOCK_BUFFER_MS = 5L * 60_000L;

    private static class TempLockWaitInfo {
        final long waitMs;
        final String unlockLabel;
        final String reloginLabel;

        TempLockWaitInfo(long waitMs, String unlockLabel, String reloginLabel) {
            this.waitMs = waitMs;
            this.unlockLabel = unlockLabel;
            this.reloginLabel = reloginLabel;
        }
    }

    public static long parseTempLockReloginDelayMs(String dialogText, long nowMs) {
        if (dialogText != null) {
            try {
                java.util.regex.Matcher m = java.util.regex.Pattern
                        .compile("(\\d{1,2}):(\\d{2})\\s*[-–]\\s*(\\d{1,2})/(\\d{1,2})/(\\d{4})")
                        .matcher(dialogText);
                if (m.find()) {
                    int hour = Integer.parseInt(m.group(1));
                    int minute = Integer.parseInt(m.group(2));
                    int day = Integer.parseInt(m.group(3));
                    int month = Integer.parseInt(m.group(4));
                    int year = Integer.parseInt(m.group(5));
                    java.util.TimeZone tz = java.util.TimeZone.getTimeZone("GMT+7");
                    java.util.Calendar cal = java.util.Calendar.getInstance(tz);
                    cal.set(year, month - 1, day, hour, minute, 0);
                    cal.set(java.util.Calendar.MILLISECOND, 0);
                    long unlockMs = cal.getTimeInMillis();
                    if (unlockMs > nowMs && (unlockMs - nowMs) <= 24L * 3600_000L) {
                        return (unlockMs - nowMs) + TEMP_LOCK_BUFFER_MS;
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        return TEMP_LOCK_BUFFER_MS;
    }

    private static TempLockWaitInfo parseTempLockReloginDelay(String dialogText) {
        long now = System.currentTimeMillis();
        long waitMs = parseTempLockReloginDelayMs(dialogText, now);
        if (waitMs > TEMP_LOCK_BUFFER_MS) {
            java.util.TimeZone tz = java.util.TimeZone.getTimeZone("GMT+7");
            java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("HH:mm");
            fmt.setTimeZone(tz);
            long unlockMs = now + (waitMs - TEMP_LOCK_BUFFER_MS);
            String unlockLabel = fmt.format(new java.util.Date(unlockMs));
            String reloginLabel = fmt.format(new java.util.Date(now + waitMs));
            return new TempLockWaitInfo(waitMs, unlockLabel, reloginLabel);
        }
        return new TempLockWaitInfo(TEMP_LOCK_BUFFER_MS, null, null);
    }

    private static boolean isTemporaryLockDialog(String lower) {
        if (lower == null)
            return false;
        return lower.contains("khóa ongame") || lower.contains("khoá ongame")
                || lower.contains("nhập mã pin sai") || lower.contains("mã pin sai")
                || lower.contains("thời gian khóa dự kiến") || lower.contains("thời gian khoá dự kiến")
                || lower.contains("tạm khóa") || lower.contains("tạm khoá");
    }

    public static boolean isActionableDisconnectPopup(String lower) {
        if (lower == null || lower.trim().isEmpty())
            return false;
        if (lower.contains("đang lấy dữ liệu") || lower.contains("xin chờ")
                || lower.contains("chờ xíu") || isNoisyInfoPopup(lower)) {
            return false;
        }
        if (lower.contains("đang đăng nhập") && !lower.contains("tài khoản đang đăng nhập")) {
            return false;
        }
        if (lower.contains("đang kết nối")) {
            return false;
        }
        if (isTemporaryLockDialog(lower)) {
            return true;
        }
        if (lower.contains("sai mật khẩu") || lower.contains("sai tài khoản")
                || lower.contains("tài khoản hoặc mật khẩu")
                || (lower.contains("mật khẩu") && (lower.contains("sai") || lower.contains("không đúng")))
                || lower.contains("tài khoản không tồn tại") || lower.contains("không chính xác")
                || lower.contains("khóa") || lower.contains("khoá")) {
            return true;
        }
        return lower.contains("mất kết nối")
                || lower.contains("kết nối thất bại")
                || lower.contains("không thể kết nối")
                || lower.contains("lỗi kết nối")
                || lower.contains("bảo trì")
                || lower.contains("quá tải")
                || lower.contains("nơi khác")
                || lower.contains("khác đăng nhập")
                || lower.contains("máy khác")
                || lower.contains("người đăng nhập")
                || lower.contains("phiên làm việc")
                || lower.contains("quá nhanh")
                || lower.contains("tài khoản đang đăng nhập")
                || lower.contains("đang online")
                || lower.contains("timeout")
                || lower.contains("socket")
                || lower.contains("thất bại");
    }

    private static boolean isNoisyInfoPopup(String lower) {
        if (lower == null)
            return false;
        if (lower.contains("mã pin chính xác") || lower.contains("tải phiên bản mới")
                || lower.contains("khu vực đã đầy") || lower.contains("đối thủ chưa sẵn sàng")) {
            return true;
        }
        if (lower.contains("lượt giải captcha")) {
            try {
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)\\s*/\\s*\\d+").matcher(lower);
                if (m.find()) {
                    int remaining = Integer.parseInt(m.group(1));
                    if (remaining > 20) {
                        return true;
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        return false;
    }

    private static String formatGoalMessage(AvatarModAdapter.PlayerStats s) {
        if (s == null)
            return "Đã hoàn thành mục tiêu up theo cài đặt!";
        if ("days".equals(s.targetReachedReason)) {
            return "Đã hết thời hạn ngày up (" + s.upDays + " ngày)! (Đã cày: " + s.earnedCoins
                    + (s.targetCoins > 0 ? (" / " + s.targetCoins) : "") + " xu)";
        }
        if (s.targetCoins > 0 && s.earnedCoins >= s.targetCoins) {
            return "Đã đạt mục tiêu up xu (" + s.earnedCoins + " / " + s.targetCoins + " xu)!";
        }
        return "Đã hoàn thành mục tiêu up xu theo cài đặt!";
    }

    private static final java.util.Set<String> farmItemBaselineEstablished = new java.util.HashSet<String>();
    private static final java.util.Set<String> fishItemBaselineEstablished = new java.util.HashSet<String>();

    private static int lastReportedFarmTotal = -1;
    private static int lastReportedFarmMaxTotal = 120;
    private static int candidateFarmCurrent = 0;
    private static int candidateFarmMax = 0;

    /**
     * Âm thầm đồng bộ mốc ban đầu của Nông Trại khi nick đang online và không farm.
     * Cập nhật tiến độ lên Web UI qua [EVENT_STATUS], tuyệt đối không in log chat
     * nhận quà giả mạo!
     */
    private static synchronized void syncFarmBaselineSilently() {
        try {
            AvatarModAdapter.ModFarmGiftStatus st = AvatarModAdapter.getModFarmGiftStatus();
            if (st != null && st.current > 0) {
                if (lastReportedFarmTotal < 0) {
                    lastReportedFarmTotal = st.current;
                    lastReportedFarmMaxTotal = st.max > 0 ? st.max : 120;
                    System.out.println("[EVENT_STATUS]: {\"item\":\"farm\",\"drop\":0,\"current\":" + st.current
                            + ",\"max\":" + lastReportedFarmMaxTotal + ",\"source\":\"farm\"}");
                }
            }
        } catch (Throwable ignored) {
        }
    }

    /**
     * Xuất tổng kết số lượng quà Nông Trại nhận được DUY NHẤT 1 LẦN sau khi hoàn
     * thành lượt chăm Farm!
     * Định dạng chuẩn gọn gàng: "🎁 [SỰ KIỆN FARM]: Đã nhận vật phẩm sự kiện (Hôm
     * nay: sl/max)"
     */
    private static synchronized void checkAndLogFarmHarvest() {
        try {
            int curCount = 0;
            int maxCount = 120;

            AvatarModAdapter.ModFarmGiftStatus st = AvatarModAdapter.getModFarmGiftStatus();
            if (st != null && st.current > 0) {
                curCount = st.current;
                maxCount = st.max > 0 ? st.max : 120;
            }

            if (curCount <= 0 && candidateFarmCurrent > 0) {
                curCount = candidateFarmCurrent;
                maxCount = candidateFarmMax > 0 ? candidateFarmMax : 120;
            }

            if (curCount <= 0)
                return;

            int prev = lastReportedFarmTotal;
            boolean isNewDay = false;
            boolean shouldLog = false;

            if (prev < 0) {
                // Thiết lập mốc ban đầu (Baseline) trước khi thu hoạch: không in log ảo!
                lastReportedFarmTotal = curCount;
                lastReportedFarmMaxTotal = maxCount;
                shouldLog = false;
            } else if (curCount < prev) {
                // Sang ngày mới:
                isNewDay = true;
                shouldLog = true;
                lastReportedFarmTotal = curCount;
                lastReportedFarmMaxTotal = maxCount;
            } else if (curCount > prev) {
                // Thu hoạch quà tăng thêm thật sự:
                shouldLog = true;
                lastReportedFarmTotal = curCount;
                lastReportedFarmMaxTotal = maxCount;
            }

            if (shouldLog) {
                String progressStr = (maxCount > 0) ? (" (Hôm nay: " + curCount + "/" + maxCount + ")")
                        : (" (Tổng: " + curCount + ")");
                System.out.println("🎁 [SỰ KIỆN FARM]: Đã nhận vật phẩm sự kiện" + progressStr);
                int dropVal = (prev > 0 && curCount > prev) ? (curCount - prev) : curCount;
                System.out.println("[EVENT_STATUS]: {\"item\":\"farm\",\"drop\":" + dropVal + ",\"current\":" + curCount
                        + ",\"max\":" + maxCount + ",\"source\":\"farm\"" + (isNewDay ? ",\"isNewDay\":true" : "")
                        + "}");
            }
        } catch (Throwable ignored) {
        }
    }

    private static byte[] buildMinimalTestClassBytes(
            String internalName,
            boolean isInterface,
            String[] fieldNames,
            String[] fieldDescs,
            boolean[] fieldStatic,
            boolean addStaticSingletonGetterDo) throws java.io.IOException {
        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
        java.io.DataOutputStream out = new java.io.DataOutputStream(baos);
        out.writeInt(0xCAFEBABE);
        out.writeShort(0);
        out.writeShort(52);

        int fCount = fieldNames == null ? 0 : fieldNames.length;
        int extraCp = addStaticSingletonGetterDo ? 4 : 0; // Utf8 "do", Utf8 "()L<name>;", NameAndType, Fieldref
        int cpCount = 10 + (fCount * 2) + extraCp;
        out.writeShort(cpCount);

        out.writeByte(1); out.writeUTF(internalName);           // #1
        out.writeByte(7); out.writeShort(1);                    // #2 Class
        out.writeByte(1); out.writeUTF("java/lang/Object");     // #3
        out.writeByte(7); out.writeShort(3);                    // #4 Class
        out.writeByte(1); out.writeUTF("<init>");               // #5
        out.writeByte(1); out.writeUTF("()V");                  // #6
        out.writeByte(1); out.writeUTF("Code");                 // #7
        out.writeByte(10); out.writeShort(4); out.writeShort(9);// #8 Object.<init>
        out.writeByte(12); out.writeShort(5); out.writeShort(6);// #9 NameAndType

        int nextCp = 10;
        int[] fNameIdx = new int[fCount];
        int[] fDescIdx = new int[fCount];
        for (int i = 0; i < fCount; i++) {
            fNameIdx[i] = nextCp++;
            out.writeByte(1); out.writeUTF(fieldNames[i]);
            fDescIdx[i] = nextCp++;
            out.writeByte(1); out.writeUTF(fieldDescs[i]);
        }
        int getterNameIdx = 0;
        int getterDescIdx = 0;
        int fieldRefIdx = 0;
        if (addStaticSingletonGetterDo) {
            getterNameIdx = nextCp++;
            out.writeByte(1); out.writeUTF("do");
            getterDescIdx = nextCp++;
            out.writeByte(1); out.writeUTF("()L" + internalName + ";");
            int natIdx = nextCp++;
            out.writeByte(12); out.writeShort(fNameIdx[0]); out.writeShort(fDescIdx[0]);
            fieldRefIdx = nextCp++;
            out.writeByte(9); out.writeShort(2); out.writeShort(natIdx);
        }

        out.writeShort(isInterface ? 0x0601 : 0x0021);
        out.writeShort(2); // this_class
        out.writeShort(4); // super_class
        out.writeShort(0); // interfaces_count

        out.writeShort(fCount);
        for (int i = 0; i < fCount; i++) {
            out.writeShort(0x0001 | (fieldStatic[i] ? 0x0008 : 0));
            out.writeShort(fNameIdx[i]);
            out.writeShort(fDescIdx[i]);
            out.writeShort(0);
        }

        int mCount = isInterface ? 0 : (addStaticSingletonGetterDo ? 2 : 1);
        out.writeShort(mCount);
        if (!isInterface) {
            // <init>()V
            out.writeShort(0x0001);
            out.writeShort(5);
            out.writeShort(6);
            out.writeShort(1); // Code attr
            out.writeShort(7);
            out.writeInt(17);
            out.writeShort(1); out.writeShort(1);
            out.writeInt(5);
            out.writeByte(0x2A); // aload_0
            out.writeByte(0xB7); out.writeShort(8); // invokespecial Object.<init>
            out.writeByte(0xB1); // return
            out.writeShort(0); out.writeShort(0);
        }
        if (addStaticSingletonGetterDo) {
            // public static <T> do()
            out.writeShort(0x0009);
            out.writeShort(getterNameIdx);
            out.writeShort(getterDescIdx);
            out.writeShort(1);
            out.writeShort(7);
            out.writeInt(16);
            out.writeShort(1); out.writeShort(0);
            out.writeInt(4);
            out.writeByte(0xB2); out.writeShort(fieldRefIdx); // getstatic
            out.writeByte(0xB0); // areturn
            out.writeShort(0); out.writeShort(0);
        }

        out.writeShort(0); // class attributes_count
        out.flush();
        return baos.toByteArray();
    }

    private static java.lang.reflect.Field findExactField(Class<?> cls, String name, boolean isStatic, String typeName) {
        for (java.lang.reflect.Field f : cls.getDeclaredFields()) {
            if (java.lang.reflect.Modifier.isStatic(f.getModifiers()) == isStatic
                    && name.equals(f.getName())
                    && typeName.equals(f.getType().getName())) {
                f.setAccessible(true);
                return f;
            }
        }
        throw new AssertionError("Missing field " + cls.getName() + "." + name + " (" + typeName + ")");
    }

    private static void testChipMixReconnectReset() throws Exception {
        final java.util.Map<String, byte[]> classBytes = new java.util.HashMap<String, byte[]>();
        classBytes.put("bK", buildMinimalTestClassBytes("bK", true, null, null, null, false));
        classBytes.put("hc", buildMinimalTestClassBytes("hc", false, null, null, null, false));
        classBytes.put("main.AngelChip", buildMinimalTestClassBytes(
                "main/AngelChip", false,
                new String[] { "if", "if" },
                new String[] { "I", "Ljava/lang/String;" },
                new boolean[] { true, true },
                false));
        classBytes.put("fJ", buildMinimalTestClassBytes(
                "fJ", false,
                new String[] { "do", "do" },
                new String[] { "LfJ;", "LbK;" },
                new boolean[] { true, false },
                true));
        classBytes.put("bX", buildMinimalTestClassBytes(
                "bX", false,
                new String[] { "do", "do", "do", "do" },
                new String[] { "LbX;", "Lhc;", "Z", "I" },
                new boolean[] { true, true, true, false },
                false));

        ClassLoader memCl = new ClassLoader(AvatarHeadlessLauncher.class.getClassLoader()) {
            @Override
            protected Class<?> findClass(String name) throws ClassNotFoundException {
                byte[] b = classBytes.get(name);
                if (b == null) throw new ClassNotFoundException(name);
                return defineClass(name, b, 0, b.length);
            }
        };

        Class<?> bkCls = memCl.loadClass("bK");
        Class<?> hcCls = memCl.loadClass("hc");
        Class<?> acCls = memCl.loadClass("main.AngelChip");
        Class<?> fjCls = memCl.loadClass("fJ");
        Class<?> bxCls = memCl.loadClass("bX");

        Object fjInst = fjCls.getDeclaredConstructor().newInstance();
        Object bxInst = bxCls.getDeclaredConstructor().newInstance();
        Object hcInst = hcCls.getDeclaredConstructor().newInstance();
        Object bkProxy = java.lang.reflect.Proxy.newProxyInstance(
                memCl, new Class<?>[] { bkCls }, (proxy, method, args) -> null);

        java.lang.reflect.Field acIfInt = findExactField(acCls, "if", true, "int");
        java.lang.reflect.Field acIfStr = findExactField(acCls, "if", true, "java.lang.String");
        java.lang.reflect.Field fjStatic = findExactField(fjCls, "do", true, "fJ");
        java.lang.reflect.Field fjSubHandler = findExactField(fjCls, "do", false, "bK");
        java.lang.reflect.Field bxStatic = findExactField(bxCls, "do", true, "bX");
        java.lang.reflect.Field bxTask = findExactField(bxCls, "do", true, "hc");
        java.lang.reflect.Field bxRun = findExactField(bxCls, "do", true, "boolean");
        java.lang.reflect.Field bxPrevCoins = findExactField(bxCls, "do", false, "int");

        acIfInt.setInt(null, 12);
        acIfStr.set(null, "keep");
        fjStatic.set(null, fjInst);
        fjSubHandler.set(fjInst, bkProxy);
        bxStatic.set(null, bxInst);
        bxTask.set(null, hcInst);
        bxRun.setBoolean(null, true);
        bxPrevCoins.setInt(bxInst, 50000);

        // Non-ChipMix guard must leave all fields untouched
        AvatarModAdapter.resetChipMixReconnectState(memCl, ModSchema.UP_XU);
        if (acIfInt.getInt(null) != 12 || fjSubHandler.get(fjInst) != bkProxy
                || bxTask.get(null) != hcInst || !bxRun.getBoolean(null) || bxPrevCoins.getInt(bxInst) != 50000) {
            throw new AssertionError("Non-ChipMix guard failed: fields were modified");
        }

        // ChipMix reset must restore AngelChip.if=8, clear fJ.do=null, clear bX.do(hc)=null, pause tracker
        AvatarModAdapter.resetChipMixReconnectState(memCl, ModSchema.CHIP_MIX);
        if (acIfInt.getInt(null) != 8) {
            throw new AssertionError("Expected main.AngelChip.if=8, got " + acIfInt.getInt(null));
        }
        if (!"keep".equals(acIfStr.get(null))) {
            throw new AssertionError("Overloaded String main.AngelChip.if was overwritten");
        }
        if (fjSubHandler.get(fjInst) != null || fjStatic.get(null) != fjInst) {
            throw new AssertionError("Expected fJ.do().do=null while preserving singleton fJ.do");
        }
        if (bxTask.get(null) != null || bxStatic.get(null) != bxInst
                || bxRun.getBoolean(null) || bxPrevCoins.getInt(bxInst) != -1) {
            throw new AssertionError("Expected bX.do(hc)=null, bX.do(boolean)=false, bX.do(int)=-1");
        }
    }

    private static void runSelfTests() {
        if (AvatarModAdapter.reconcileEarnedCoins(81182044L, 81182044L, 2000000, 83182044) != 2000000) {
            throw new AssertionError("Positive reconnect spike failed");
        }
        if (AvatarModAdapter.reconcileEarnedCoins(12051966L, 12051966L, 1709956, -10342010) != 1709956) {
            throw new AssertionError("Negative reconnect drop failed");
        }
        if (AvatarModAdapter.reconcileEarnedCoins(100000L, 300000L, 50000, 250000) != 250000) {
            throw new AssertionError("Normal balance increase failed");
        }
        if (AvatarModAdapter.reconcileEarnedCoins(1000000L, 700000L, 200000, -100000) != -100000) {
            throw new AssertionError("Normal balance decrease failed");
        }
        java.util.Calendar cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("GMT+7"));
        cal.set(2026, java.util.Calendar.DECEMBER, 18, 3, 54, 0);
        cal.set(java.util.Calendar.MILLISECOND, 0);
        long expectedDelay = (2L * 3600_000L) + TEMP_LOCK_BUFFER_MS;
        long actualDelay = parseTempLockReloginDelayMs(
                "Bạn bị khóa ongame vì nhập mã pin sai quá nhiều lần. Thời gian khóa dự kiến 5:54 - 18/12/2026 (OK)",
                cal.getTimeInMillis());
        if (actualDelay != expectedDelay) {
            throw new AssertionError("Temp lock delay mismatch: " + actualDelay + " != " + expectedDelay);
        }
        if (parseTempLockReloginDelayMs("Tài khoản tạm khóa", cal.getTimeInMillis()) != TEMP_LOCK_BUFFER_MS) {
            throw new AssertionError("Temp lock fallback failed");
        }
        if (!isActionableDisconnectPopup("kết nối thất bại. xin kiểm tra kết nối wifi/3g (ok)")) {
            throw new AssertionError("Expected actionable disconnect popup for connection failure");
        }
        if (!isActionableDisconnectPopup("bạn bị khóa ongame vì nhập mã pin sai quá nhiều lần")) {
            throw new AssertionError("Expected actionable disconnect popup for temp lock");
        }
        if (isActionableDisconnectPopup("xin chờ...") || isActionableDisconnectPopup("đang kết nối tới máy chủ")
                || isActionableDisconnectPopup("khu vực đã đầy")) {
            throw new AssertionError("Benign info/loading popup should not trigger early break");
        }
        try {
            testChipMixReconnectReset();
        } catch (Exception e) {
            throw new AssertionError("ChipMix reconnect reset test failed", e);
        }
        System.out.println("SELFTEST_OK");
    }

    public static void main(String[] args) {
        if (args != null && args.length > 0 && "--selftest".equals(args[0])) {
            runSelfTests();
            return;
        }
        try {
            System.setOut(new java.io.PrintStream(System.out, true, "UTF-8"));
            System.setErr(new java.io.PrintStream(System.err, true, "UTF-8"));
        } catch (Exception ignored) {
        }

        // Thiết lập Authenticator cho Proxy trước khi khởi động bất kỳ kết nối mạng nào
        setupProxyAuthenticator();

        if (args != null && args.length > 0) {
            activeJarPath = args[args.length - 1];
        }

        // Tự động kiểm tra file game ngay khi khởi động
        checkAndRestoreGameJar(activeJarPath);

        String rawUser = System.getProperty("avatar.user");
        if (rawUser == null || rawUser.isEmpty()) {
            rawUser = System.getenv("AVATAR_USER");
        }
        final String customUser = rawUser;

        String rawPass = System.getProperty("avatar.pass");
        if (rawPass == null || rawPass.isEmpty()) {
            rawPass = System.getenv("AVATAR_PASS");
        }
        final String customPass = rawPass;
        String customServer = System.getProperty("avatar.server");
        String[] defaultServers = new String[] { "Hoàn Mỹ", "Diệu Kỳ", "Huyền Diệu", "Thần Tiên", "Mộng Mơ", "Song Tử",
                "Bạch Dương" };
        String resolvedServerName = System.getProperty("avatar.serverName");

        int serverId = 0;
        if (customServer != null && !customServer.isEmpty()) {
            try {
                int sId = Integer.parseInt(customServer);
                serverId = sId;
                if (sId >= 0 && sId < defaultServers.length) {
                    resolvedServerName = defaultServers[sId];
                }
            } catch (Exception ignored) {
            }
        }

        final int finalServerId = serverId;
        final String finalServerName = (resolvedServerName != null && !resolvedServerName.isEmpty())
                ? resolvedServerName
                : "Hoàn Mỹ";

        final String initialAutoStartType = System.getProperty("avatar.autoStartType");
        final String[] persistentAutoHolder = new String[] {
                (initialAutoStartType != null && !initialAutoStartType.isEmpty()) ? initialAutoStartType : null };
        final boolean[] isCurrentlyOnlineHolder = new boolean[] { false };

        if (persistentAutoHolder[0] != null) {
            String friendly = AvatarModAdapter.getAutoFriendlyName(persistentAutoHolder[0]);
            System.out.println(
                    "⏳ [CHỜ VÀO GAME]: Đã ghi nhớ [" + friendly + "], bot sẽ tự động kích hoạt ngay khi vào game!");
            System.out.println("[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"pending\",\"autoType\":\""
                    + persistentAutoHolder[0] + "\",\"message\":\"Đang chờ vào game để chạy " + friendly + "...\"}");
        }

        final java.io.ByteArrayOutputStream stdinLineBuf = new java.io.ByteArrayOutputStream(256);

        // 1. Thread giám sát và tự động đăng nhập / kết nối lại + thăm dò lệnh STDIN không cần thread riêng
        Thread supervisorThread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    System.out.println("[QUY TRÌNH] 1. Đang khởi động giả lập Avatar (chờ 8 giây)...");
                    sleepWithCommandPoll(8000L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);

                    // Nạp cấu hình Farm, Diamond, Fish, SellOre vào game & RMS ngay khi giả lập tải
                    // xong
                    String initFarmB64 = System.getProperty("avatar.farmSettingsB64");
                    if (initFarmB64 != null && !initFarmB64.isEmpty()) {
                        try {
                            byte[] decoded = java.util.Base64.getDecoder().decode(initFarmB64);
                            AvatarModAdapter.applyFarmSetup(new String(decoded, "UTF-8"));
                        } catch (Throwable ignored) {
                        }
                    }

                    String initDiamondB64 = System.getProperty("avatar.diamondSettingsB64");
                    if (initDiamondB64 != null && !initDiamondB64.isEmpty()) {
                        try {
                            byte[] decoded = java.util.Base64.getDecoder().decode(initDiamondB64);
                            AvatarModAdapter.applyDiamondSetup(new String(decoded, "UTF-8"));
                        } catch (Throwable ignored) {
                        }
                    }

                    String initFishB64 = System.getProperty("avatar.fishSettingsB64");
                    if (initFishB64 != null && !initFishB64.isEmpty()) {
                        try {
                            byte[] decoded = java.util.Base64.getDecoder().decode(initFishB64);
                            AvatarModAdapter.applyFishSetup(new String(decoded, "UTF-8"));
                        } catch (Throwable ignored) {
                        }
                    }

                    String initSellOreB64 = System.getProperty("avatar.sellOreSettingsB64");
                    if (initSellOreB64 != null && !initSellOreB64.isEmpty()) {
                        try {
                            byte[] decoded = java.util.Base64.getDecoder().decode(initSellOreB64);
                            AvatarModAdapter.applySellOreSetup(new String(decoded, "UTF-8"));
                        } catch (Throwable ignored) {
                        }
                    }

                    long clWaitStart = System.currentTimeMillis();
                    while (AvatarModAdapter.getClassLoader() == null
                            && System.currentTimeMillis() - clWaitStart < 15000L) {
                        Thread.sleep(500);
                    }
                    if (AvatarModAdapter.getClassLoader() == null) {
                        System.err.println("⚠️ [CẢNH BÁO KHỞI ĐỘNG]: Chưa nạp được game MIDlet sau 15s (current="
                                + AvatarModAdapter.getCurrentMidletName() + ")");
                    }

                    System.out.println("[QUY TRÌNH] 2. Bắt đầu kết nối & đăng nhập tài khoản...");
                    lastLoginAttemptTime = System.currentTimeMillis();
                    AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName);

                    boolean initialSetupApplied = false;
                    boolean isCurrentlyOnline = false;
                    long playerNullSince = 0;
                    AvatarModAdapter.AutoTaskInfo lastAutoTask = null;

                    // Bộ theo dõi sự kiện game thông minh chống trùng lặp (Deduplicated Event
                    // Tracker tách riêng Farm & Fish)
                    String lastReportedPopupText = null;
                    String lastHandledEventPopupText = null;
                    int consecutiveReconnectAttempts = 0;
                    String lastReconnectReason = "";

                    // 1. Tiến độ sự kiện Câu Cá (Fish): hạn mức và số lượng riêng biệt
                    final java.util.Map<String, Integer> lastReportedFishCounts = new java.util.LinkedHashMap<String, Integer>();
                    final java.util.Map<String, Integer> lastReportedFishMax = new java.util.LinkedHashMap<String, Integer>();

                    // Tải mốc ban đầu từ RAM khi vừa đăng nhập (để Web UI biết tiến độ, TUYỆT ĐỐI
                    // KHÔNG in log chat nhận quà)
                    syncFarmBaselineSilently();

                    boolean wasFarming = false;
                    boolean didPostLoginGc = false;

                    // Vòng lặp giám sát liên tục 24/7
                    while (true) {
                        isCurrentlyOnlineHolder[0] = isCurrentlyOnline;
                        // Thăm dò Dialog nhanh & Snapshot sự kiện mỗi 250ms trong 10 chu kỳ = 2.5s
                        for (int subTick = 0; subTick < 10; subTick++) {
                            sleepWithCommandPoll(250L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);

                            // Xác định loại Auto đang hoạt động tại thời điểm này
                            AvatarModAdapter.AutoTaskInfo curTask = AvatarModAdapter.getActiveAutoTask();
                            boolean isCurrentlyFishing = curTask != null && "fish".equalsIgnoreCase(curTask.autoType);
                            boolean isCurrentlyFarming = curTask != null && "farm".equalsIgnoreCase(curTask.autoType);

                            // Khi bot vừa kết thúc lượt Auto Farm -> xuất tổng kết 1 LẦN DUY NHẤT toàn bộ
                            // quà nhận được
                            if (wasFarming && !isCurrentlyFarming) {
                                checkAndLogFarmHarvest();
                            }
                            wasFarming = isCurrentlyFarming;

                            // 1. ĐỌC TRỰC TIẾP TỪ BỘ NHỚ RAM MOD (SkGift)
                            // 1.1. Dành cho Câu Cá: SkGift quét mảng NPC (gN/gName/gX/gY)
                            java.util.List<AvatarModAdapter.ModEventGiftItem> skSnapshot = AvatarModAdapter
                                    .getModEventGiftSnapshot();
                            boolean hasModGiftEngine = (skSnapshot != null);

                            if (hasModGiftEngine && isCurrentlyFishing) {
                                for (AvatarModAdapter.ModEventGiftItem it : skSnapshot) {
                                    if (!lastReportedFishCounts.containsKey(it.itemName)) {
                                        lastReportedFishCounts.put(it.itemName, it.currentCount);
                                        lastReportedFishMax.put(it.itemName, it.maxCount);
                                    } else {
                                        int prev = lastReportedFishCounts.get(it.itemName);
                                        if (it.currentCount > prev) {
                                            int added = it.currentCount - prev;
                                            lastReportedFishCounts.put(it.itemName, it.currentCount);
                                            lastReportedFishMax.put(it.itemName, it.maxCount);

                                            String pStr = (it.maxCount > 0)
                                                    ? (" (Hôm nay: " + it.currentCount + "/" + it.maxCount + ")")
                                                    : (" (Tổng: " + it.currentCount + ")");
                                            System.out.println(
                                                    "🎁 [SỰ KIỆN FISH]: Nhận +" + added + " " + it.itemName + pStr);
                                            System.out.println("[EVENT_STATUS]: {\"item\":\""
                                                    + AvatarModAdapter.escapeJson(it.itemName) + "\",\"drop\":" + added
                                                    + ",\"current\":" + it.currentCount + ",\"max\":" + it.maxCount
                                                    + ",\"source\":\"fish\"}");
                                        }
                                    }
                                }
                            }

                            // 1.2. Dành cho Nông Trại: Nếu không đang farm, âm thầm đồng bộ mốc ban đầu
                            // (Baseline) khi có vật phẩm trong RAM
                            if (!isCurrentlyFarming) {
                                syncFarmBaselineSilently();
                            }

                            // 2. Xử lý Dialog Game (Chỉ Type 2: Modal Dialogs thực sự mới được log làm
                            // [POPUP GAME]):
                            String currentDialog = AvatarModAdapter.checkActiveGameDialog();
                            String candidateDialog = currentDialog;

                            // Type 3: Chữ bay chạy ngang đầu màn hình (bx.if) hoặc Tab Chat Admin CHỈ dùng
                            // để quét quà sự kiện,
                            // TUYỆT ĐỐI KHÔNG gán vào candidateDialog để tránh in nhầm thành [POPUP GAME]:
                            String eventCandidate = candidateDialog;
                            if (eventCandidate == null || eventCandidate.trim().isEmpty()) {
                                eventCandidate = AvatarModAdapter.checkFlyingBannerMessage();
                            }
                            if (eventCandidate == null || eventCandidate.trim().isEmpty()) {
                                eventCandidate = AvatarModAdapter.checkAdminChatMessage();
                            }

                            if (eventCandidate != null && !eventCandidate.trim().isEmpty()) {
                                AvatarModAdapter.EventProgressInfo ev = AvatarModAdapter.parseEventText(eventCandidate);
                                if (ev != null) {
                                    // Tự động đóng popup sự kiện nếu đang có dialog mở
                                    if (currentDialog != null) {
                                        AvatarModAdapter.dismissCurrentDialog();
                                    }

                                    // Chống đếm lặp cùng 1 popup khi dialog/banner giữ chuỗi trong RAM
                                    if (!eventCandidate.equals(lastHandledEventPopupText)) {
                                        lastHandledEventPopupText = eventCandidate;

                                        // Bỏ hoàn toàn khối 2 của fish. Quà fish chỉ đọc từ SkGift ở Khối 1!
                                        if (isCurrentlyFarming
                                                || (ev.source != null && ev.source.toLowerCase().contains("farm"))) {
                                            if (ev.currentCount > 0) {
                                                candidateFarmCurrent = ev.currentCount;
                                            }
                                            if (ev.maxCount > 0) {
                                                candidateFarmMax = ev.maxCount;
                                            }
                                        }
                                    }
                                }
                            }

                            // Chỉ in log [POPUP GAME] đối với modal dialog thực tế (Type 2):
                            if (candidateDialog != null && !candidateDialog.trim().isEmpty()) {
                                AvatarModAdapter.EventProgressInfo ev = AvatarModAdapter
                                        .parseEventText(candidateDialog);
                                if (ev == null && !candidateDialog.equals(lastReportedPopupText)) {
                                    String lowerDlg = candidateDialog.toLowerCase();
                                    // Bỏ qua các popup loading/chờ nội bộ và popup thông tin lặp không cần spam log
                                    boolean isRepeatedOfflinePopup = !isCurrentlyOnline && consecutiveReconnectAttempts >= 1
                                            && (lowerDlg.contains("bảo trì") || lowerDlg.contains("kết nối thất bại")
                                                    || lowerDlg.contains("mất kết nối"))
                                            && candidateDialog.equals(lastReconnectReason);
                                    if (!lowerDlg.contains("đang lấy dữ liệu") && !lowerDlg.contains("xin chờ")
                                            && !lowerDlg.contains("chờ xíu")
                                            && !isNoisyInfoPopup(lowerDlg)
                                            && !isRepeatedOfflinePopup
                                            && !(lowerDlg.contains("đang đăng nhập") && !lowerDlg.contains("tài khoản đang đăng nhập"))) {
                                        lastReportedPopupText = candidateDialog;
                                        System.out.println("💬 [POPUP GAME]: " + candidateDialog);
                                        if (isCurrentlyFarming && (lowerDlg.contains("chăm sóc xong")
                                                || lowerDlg.contains("đã chăm sóc"))) {
                                            checkAndLogFarmHarvest();
                                        }
                                    }
                                }
                                String breakLower = candidateDialog.toLowerCase();
                                boolean withinLoginGrace = !isCurrentlyOnline && (
                                        ((breakLower.contains("tài khoản đang đăng nhập") || breakLower.contains("đang online"))
                                                && (System.currentTimeMillis() - lastLoginAttemptTime < 15000L))
                                        || (breakLower.contains("mất kết nối")
                                                && (System.currentTimeMillis() - lastLoginAttemptTime < 3000L)));
                                if (!withinLoginGrace && isActionableDisconnectPopup(breakLower)) {
                                    break;
                                }
                            }
                        }

                        if (hasPermanentError) {
                            Thread.sleep(5000);
                            continue;
                        }

                        // 2.0. Kiểm tra hoàn thành mục tiêu trực tiếp từ số liệu Mod trong RAM (CHỈ KHI
                        // ĐANG ONLINE TRONG GAME)
                        if (isCurrentlyOnline && AvatarModAdapter.isTargetReached()) {
                            isCurrentlyOnline = false;
                            AvatarModAdapter.PlayerStats s = AvatarModAdapter.extractPlayerStats();
                            String prefix = getGoalPrefix(s);
                            String goalMsg = formatGoalMessage(s);
                            System.out.println(
                                    prefix + ": " + goalMsg + (s != null ? (" (Số dư: " + s.coins + " xu)") : ""));
                            System.out.println("[ACCOUNT_STATUS]: {\"state\":\"target_reached\",\"message\":\""
                                    + goalMsg + "\",\"isTargetReached\":true,\"isCompleted\":true}");
                            AvatarModAdapter.dismissCurrentDialog();
                            AvatarModAdapter.stopModAuto();
                            Thread.sleep(2000);
                            System.exit(0);
                            return;
                        }

                        // 2.0.5. Đọc trạng thái Socket & Nhân vật thực tế trong Game trước khi xử lý Popup
                        // (Tránh để popup cũ lúc kết nối gây hiểu nhầm khi nhân vật đã thực sự vào game)
                        boolean connectedNow = AvatarModAdapter.isNetworkConnected();
                        boolean inWorldNow = AvatarModAdapter.isPlayerInWorld();

                        // 2.1. Kiểm tra thông báo từ Server / Mod (Popup Dialog)
                        String currentDialog = AvatarModAdapter.checkActiveGameDialog();

                        if (currentDialog != null && !currentDialog.trim().isEmpty()) {
                            String lower = currentDialog.toLowerCase();

                            // 0. Kiểm tra hoàn thành mục tiêu Up Xu / Hết hạn ngày Up từ Popup Mod
                            if (lower.contains("đạt yêu cầu") || lower.contains("up xup theo")
                                    || lower.contains("up xu theo") || lower.contains("hoàn thành mục tiêu")) {
                                isCurrentlyOnline = false;
                                isCurrentlyOnlineHolder[0] = false;
                                AvatarModAdapter.PlayerStats s = AvatarModAdapter.extractPlayerStats();
                                String goalMsg = (s != null && s.targetCoins > 0)
                                        ? ("Đã đạt mục tiêu up xu (" + s.earnedCoins + " / " + s.targetCoins + " xu)!")
                                        : currentDialog;
                                System.out.println("🏆 [HOÀN THÀNH MỤC TIÊU TỪ MOD]: " + goalMsg);
                                System.out.println("[ACCOUNT_STATUS]: {\"state\":\"target_reached\",\"message\":\""
                                        + goalMsg + "\",\"isTargetReached\":true,\"isCompleted\":true}");
                                AvatarModAdapter.dismissCurrentDialog();
                                AvatarModAdapter.stopModAuto();
                                Thread.sleep(2000);
                                System.exit(0);
                                return;
                            }

                            // 0.5. Kiểm tra khóa tạm OnGame / nhập sai mã PIN -> Đăng xuất, chờ hết giờ khóa + 5 phút (hoặc 5 phút) rồi vào lại
                            if (isTemporaryLockDialog(lower)) {
                                isCurrentlyOnline = false;
                                isCurrentlyOnlineHolder[0] = false;
                                playerNullSince = 0;
                                lastReportedPopupText = null;
                                AvatarModAdapter.pauseTaskControllerCoinTracker();
                                AvatarModAdapter.stopModAuto();
                                AvatarModAdapter.resetKeepAliveState();
                                AvatarModAdapter.cancelModAutoReconnect();
                                AvatarModAdapter.dismissCurrentDialogOnly();
                                AvatarModAdapter.forceResetNetworkSocket();
                                TempLockWaitInfo lockWait = parseTempLockReloginDelay(currentDialog);
                                String statusMsg = (lockWait.reloginLabel != null)
                                        ? ("Tạm khóa OnGame/PIN đến " + lockWait.unlockLabel + " — đã đăng xuất, tự vào lại lúc " + lockWait.reloginLabel + "...")
                                        : "Tạm khóa OnGame/PIN — đã đăng xuất, tự vào lại sau 5 phút...";
                                String logLine = (lockWait.reloginLabel != null)
                                        ? ("⚠️ [TẠM KHÓA]: " + currentDialog + " -> Đã đăng xuất, tự động vào lại lúc " + lockWait.reloginLabel + " (sau giờ mở khóa 5 phút)...")
                                        : ("⚠️ [TẠM KHÓA]: " + currentDialog + " -> Đã đăng xuất, tự động vào lại sau 5 phút...");
                                System.out.println("[ACCOUNT_STATUS]: {\"state\":\"disconnected\",\"message\":\""
                                        + statusMsg.replace("\"", "'") + "\",\"isError\":false,\"isMaintenance\":false}");
                                System.out.println(logLine);
                                sleepWithCommandPoll(lockWait.waitMs, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
                                consecutiveReconnectAttempts = 0;
                                lastReconnectReason = "";
                                lastLoginAttemptTime = System.currentTimeMillis();
                                AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName, false);
                                continue;
                            }

                            // 1. Kiểm tra lỗi xác thực tài khoản (Sai pass, tài khoản không đúng)
                            if (lower.contains("sai mật khẩu") || lower.contains("sai tài khoản")
                                    || lower.contains("tài khoản hoặc mật khẩu")
                                    || (lower.contains("mật khẩu") && (lower.contains("sai") || lower.contains("không đúng")))
                                    || lower.contains("tài khoản không tồn tại") || lower.contains("không chính xác")) {
                                isCurrentlyOnline = false;
                                isCurrentlyOnlineHolder[0] = false;
                                System.err.println("❌ [LỖI XÁC THỰC TỪ SERVER]: " + currentDialog);
                                System.out.println("[ACCOUNT_STATUS]: {\"state\":\"auth_error\",\"message\":\""
                                        + currentDialog + "\",\"isError\":true}");
                                hasPermanentError = true;
                                AvatarModAdapter.dismissCurrentDialog();
                                try {
                                    Thread.sleep(1500);
                                } catch (Throwable ignored) {
                                }
                                System.exit(2);
                                return;
                            }

                            // 2. Tài khoản bị khóa
                            if (lower.contains("khóa") || lower.contains("khoá")) {
                                isCurrentlyOnline = false;
                                isCurrentlyOnlineHolder[0] = false;
                                System.err.println("❌ [TÀI KHOẢN BỊ KHÓA]: " + currentDialog);
                                System.out.println("[ACCOUNT_STATUS]: {\"state\":\"account_locked\",\"message\":\""
                                        + currentDialog + "\",\"isError\":true}");
                                hasPermanentError = true;
                                AvatarModAdapter.dismissCurrentDialog();
                                try {
                                    Thread.sleep(1500);
                                } catch (Throwable ignored) {
                                }
                                System.exit(2);
                                return;
                            }

                            // 2.5. Phát hiện hộp thoại xác nhận "Bạn có muốn thoát? (Có, Không)"
                            if (lower.contains("muốn thoát") || lower.contains("bạn có muốn thoát")) {
                                System.out.println("💬 [TỪ CHỐI THOÁT GAME]: Hộp thoại xác nhận \"" + currentDialog
                                        + "\" -> Đã tự động đóng/chọn Không để tiếp tục treo game!");
                                AvatarModAdapter.dismissCurrentDialog();
                                continue;
                            }

                            // 3. Popup lỗi có nút Thoát lúc khởi động -> Bấm Thoát, kiểm tra xem file có
                            // mất/hỏng không
                            if (!isCurrentlyOnline && !inWorldNow && !lower.contains("muốn thoát")
                                    && (currentDialog.contains("(Thoát)") || currentDialog.contains("(Exit)")
                                            || lower.contains("ứng dụng sai"))
                                    && !lower.contains("đối thủ") && !lower.contains("bỏ cuộc")
                                    && !lower.contains("để sau")) {
                                System.err.println("⚠️ [PHÁT HIỆN POPUP CÓ NÚT THOÁT]: \"" + currentDialog
                                        + "\" -> Bấm Thoát & Kiểm tra file game...");
                                AvatarModAdapter.dismissCurrentDialog();
                                checkAndRestoreGameJar(activeJarPath);
                                Thread.sleep(1500);
                                System.exit(1);
                                return;
                            }

                            // 4. Các thông báo nạp game bình thường -> Bỏ qua, chờ game nạp xong
                            if (lower.contains("đang lấy dữ liệu") || lower.contains("đang kết nối")
                                    || lower.contains("đang tải") || lower.contains("đang cập nhật")
                                    || lower.contains("xin chờ")
                                    || (lower.contains("đang đăng nhập") && !lower.contains("tài khoản đang đăng nhập"))) {
                                // Cho game nạp tự nhiên, không ngắt vòng lặp
                            } else if (isCurrentlyOnline || (connectedNow && inWorldNow)) {
                                // 5. NẾU ĐANG ONLINE TRONG GAME (hoặc socket sống & nhân vật đã vào map):
                                // Chỉ ngắt kết nối khi thực sự có popup kick từ server (Nơi khác đăng nhập, Mất kết nối khi socket không còn)
                                if (lower.contains("nơi khác") || lower.contains("khác đăng nhập")
                                        || lower.contains("máy khác") || lower.contains("người đăng nhập")
                                        || lower.contains("phiên làm việc") || lower.contains("bảo trì")
                                        || ((!connectedNow || !inWorldNow) && (lower.contains("mất kết nối")
                                                || lower.contains("kết nối thất bại") || lower.contains("quá nhanh")
                                                || lower.contains("đang online")))) {
                                    isCurrentlyOnline = false;
                                    isCurrentlyOnlineHolder[0] = false;
                                    AvatarModAdapter.pauseTaskControllerCoinTracker();
                                    playerNullSince = 0;
                                    lastReportedPopupText = null;
                                    AvatarModAdapter.resetKeepAliveState();
                                    AvatarModAdapter.cancelModAutoReconnect();
                                    System.out.println("[ACCOUNT_STATUS]: {\"state\":\"disconnected\",\"message\":\""
                                            + currentDialog + " (Thử lại sau 20s)...\"}");
                                    if (System.getProperty("avatar.debug") != null) {
                                        System.out.println("🔍 [NET_DEBUG] (on_error_popup): " + AvatarModAdapter.getNetworkDebugInfo());
                                    }
                                    AvatarModAdapter.dismissCurrentDialogOnly();
                                    AvatarModAdapter.forceResetNetworkSocket();
                                    consecutiveReconnectAttempts++;
                                    String shortReason = currentDialog;
                                    boolean reasonChanged = !shortReason.equals(lastReconnectReason);
                                    lastReconnectReason = shortReason;
                                    if (consecutiveReconnectAttempts == 1) {
                                        System.out.println("⚠️ [MẤT KẾT NỐI]: " + shortReason + " -> Tự động kết nối lại sau 20 giây...");
                                    } else if (reasonChanged || (consecutiveReconnectAttempts % 5 == 0)) {
                                        System.out.println("⏳ [ĐANG THỬ KẾT NỐI LẠI]: Lần thử thứ " + consecutiveReconnectAttempts + " (" + shortReason + ")...");
                                    }
                                    sleepWithCommandPoll(20000L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
                                    lastLoginAttemptTime = System.currentTimeMillis();
                                    AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName, consecutiveReconnectAttempts > 1);
                                    continue;
                                }
                                // Popup thông thường hoặc popup cũ còn sót khi đã vào map thành công -> Tự đóng để tiếp tục
                                AvatarModAdapter.dismissCurrentDialogOnly();
                            } else {
                                // 6. NẾU ĐANG NGOÀI MÀN HÌNH ĐĂNG NHẬP (!isCurrentlyOnline && !inWorldNow):
                                if (lower.contains("chào mừng") || lower.contains("thông báo")
                                        || lower.contains("phiên bản") || lower.contains("hướng dẫn")
                                        || lower.contains("cập nhật")) {
                                    AvatarModAdapter.dismissCurrentDialog();
                                    continue;
                                }
                                // Nếu "Tài khoản đang đăng nhập" xuất hiện trong 15s đầu lúc đang bắt tay, cho phép chờ thêm chút
                                if ((lower.contains("tài khoản đang đăng nhập") || lower.contains("đang online"))
                                        && (System.currentTimeMillis() - lastLoginAttemptTime < 15000L)) {
                                    AvatarModAdapter.dismissCurrentDialogOnly();
                                    continue;
                                }
                                boolean isConnectionErrorPopup = lower.contains("mất kết nối")
                                        || lower.contains("kết nối thất bại")
                                        || lower.contains("không thể kết nối")
                                        || lower.contains("lỗi kết nối")
                                        || lower.contains("bảo trì")
                                        || lower.contains("quá tải")
                                        || lower.contains("nơi khác")
                                        || lower.contains("khác đăng nhập")
                                        || lower.contains("máy khác")
                                        || lower.contains("người đăng nhập")
                                        || lower.contains("phiên làm việc")
                                        || lower.contains("quá nhanh")
                                        || lower.contains("tài khoản đang đăng nhập")
                                        || lower.contains("đang online")
                                        || lower.contains("timeout")
                                        || lower.contains("socket")
                                        || lower.contains("thất bại");
                                if (isConnectionErrorPopup) {
                                    if (lower.contains("mất kết nối")
                                            && (System.currentTimeMillis() - lastLoginAttemptTime < 3000L)) {
                                        AvatarModAdapter.dismissCurrentDialogOnly();
                                        continue;
                                    }
                                    isCurrentlyOnline = false;
                                    isCurrentlyOnlineHolder[0] = false;
                                    AvatarModAdapter.pauseTaskControllerCoinTracker();
                                    playerNullSince = 0;
                                    lastReportedPopupText = null;
                                    AvatarModAdapter.resetKeepAliveState();
                                    AvatarModAdapter.cancelModAutoReconnect();
                                    System.out.println("[ACCOUNT_STATUS]: {\"state\":\"disconnected\",\"message\":\""
                                            + currentDialog + " (Thử lại sau 20s)...\"}");
                                    if (System.getProperty("avatar.debug") != null) {
                                        System.out.println("🔍 [NET_DEBUG] (on_error_popup): " + AvatarModAdapter.getNetworkDebugInfo());
                                    }
                                    AvatarModAdapter.dismissCurrentDialogOnly();
                                    AvatarModAdapter.cancelModAutoReconnect();
                                    AvatarModAdapter.forceResetNetworkSocket();
                                    consecutiveReconnectAttempts++;
                                    String shortReason = currentDialog;
                                    boolean reasonChanged = !shortReason.equals(lastReconnectReason);
                                    lastReconnectReason = shortReason;
                                    if (consecutiveReconnectAttempts == 1) {
                                        System.out.println("⚠️ [MẤT KẾT NỐI]: " + shortReason + " -> Tự động kết nối lại sau 20 giây...");
                                    } else if (reasonChanged || (consecutiveReconnectAttempts % 5 == 0)) {
                                        System.out.println("⏳ [ĐANG THỬ KẾT NỐI LẠI]: Lần thử thứ " + consecutiveReconnectAttempts + " (" + shortReason + ")...");
                                    }
                                    sleepWithCommandPoll(20000L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
                                    lastLoginAttemptTime = System.currentTimeMillis();
                                    AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName, consecutiveReconnectAttempts > 1);
                                    continue;
                                }
                                // Popup thông tin khác (vd: lượt giải captcha còn lại, mã PIN chính xác...) -> Tự đóng, không ngắt socket
                                AvatarModAdapter.dismissCurrentDialogOnly();
                                continue;
                            }
                        }

                        // 2.2. Kiểm tra trạng thái người chơi thực tế trong map & kết nối mạng socket
                        boolean connected = AvatarModAdapter.isNetworkConnected();
                        boolean inWorld = AvatarModAdapter.isPlayerInWorld();
                        long now = System.currentTimeMillis();

                        // 2.2.0. Phát hiện nhân vật bị ĐĂNG XUẤT hoặc ĐÓNG SOCKET MẤT KẾT NỐI
                        if (isCurrentlyOnline) {
                            if (!connected) {
                                // Xác nhận lại sau 1 giây để tránh báo giả khi CPU chậm đang chuyển map
                                try {
                                    Thread.sleep(1000L);
                                } catch (InterruptedException ignored) {
                                }
                                connected = AvatarModAdapter.isNetworkConnected();
                            }
                            if (!connected) {
                                // Socket thực sự đã đóng
                                isCurrentlyOnline = false;
                                isCurrentlyOnlineHolder[0] = false;
                                AvatarModAdapter.pauseTaskControllerCoinTracker();
                                playerNullSince = 0;
                                lastReportedPopupText = null;
                                AvatarModAdapter.resetKeepAliveState();
                                AvatarModAdapter.cancelModAutoReconnect();
                                System.out.println(
                                        "[ACCOUNT_STATUS]: {\"state\":\"disconnected\",\"message\":\"Mất kết nối / Đóng socket, đang đăng nhập lại sau 20s...\"}");
                                AvatarModAdapter.dismissCurrentDialogOnly();
                                AvatarModAdapter.forceResetNetworkSocket();
                                consecutiveReconnectAttempts++;
                                String shortReason = "Đóng socket / mất kết nối";
                                boolean reasonChanged = !shortReason.equals(lastReconnectReason);
                                lastReconnectReason = shortReason;
                                if (consecutiveReconnectAttempts == 1) {
                                    System.out.println("⚠️ [MẤT KẾT NỐI]: " + shortReason + " -> Tự động kết nối lại sau 20 giây...");
                                } else if (reasonChanged || (consecutiveReconnectAttempts % 5 == 0)) {
                                    System.out.println("⏳ [ĐANG THỬ KẾT NỐI LẠI]: Lần thử thứ " + consecutiveReconnectAttempts + " (" + shortReason + ")...");
                                }
                                sleepWithCommandPoll(20000L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
                                lastLoginAttemptTime = System.currentTimeMillis();
                                AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName, consecutiveReconnectAttempts > 1);
                                continue;
                            } else if (!inWorld) {
                                // Socket vẫn mở nhưng nhân vật chưa ở trong map (có thể đang chuyển map/khu)
                                // Cho phép grace period 10 giây để game nạp map xong trước khi coi là bị đăng xuất
                                if (playerNullSince == 0) {
                                    playerNullSince = now;
                                } else if (now - playerNullSince > 10000L) {
                                    isCurrentlyOnline = false;
                                    isCurrentlyOnlineHolder[0] = false;
                                    AvatarModAdapter.pauseTaskControllerCoinTracker();
                                    playerNullSince = 0;
                                    lastReportedPopupText = null;
                                    AvatarModAdapter.resetKeepAliveState();
                                    AvatarModAdapter.cancelModAutoReconnect();
                                    System.out.println(
                                            "[ACCOUNT_STATUS]: {\"state\":\"disconnected\",\"message\":\"Bị đăng xuất khỏi nhân vật, đang đăng nhập lại sau 20s...\"}");
                                    AvatarModAdapter.dismissCurrentDialogOnly();
                                    AvatarModAdapter.forceResetNetworkSocket();
                                    consecutiveReconnectAttempts++;
                                    String shortReason = "Đăng xuất khỏi nhân vật";
                                    boolean reasonChanged = !shortReason.equals(lastReconnectReason);
                                    lastReconnectReason = shortReason;
                                    if (consecutiveReconnectAttempts == 1) {
                                        System.out.println("⚠️ [MẤT KẾT NỐI]: " + shortReason + " -> Tự động kết nối lại sau 20 giây...");
                                    } else if (reasonChanged || (consecutiveReconnectAttempts % 5 == 0)) {
                                        System.out.println("⏳ [ĐANG THỬ KẾT NỐI LẠI]: Lần thử thứ " + consecutiveReconnectAttempts + " (" + shortReason + ")...");
                                    }
                                    sleepWithCommandPoll(20000L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
                                    lastLoginAttemptTime = System.currentTimeMillis();
                                    AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName, consecutiveReconnectAttempts > 1);
                                    continue;
                                }
                            } else {
                                playerNullSince = 0;
                            }
                        }

                        // 2.2.1. Đang ở ngoài màn hình game (chưa online):
                        // - Nếu socket đã đóng (!connected): Chờ tối đa 45 giây (bao gồm timeout của game trên ARM) rồi kết nối lại
                        // - Nếu socket đang kết nối nhưng chưa vào map (!inWorld): Cho phép chờ tối đa 55 giây để game nạp xong
                        boolean isSocketDead = !connected && (now - lastLoginAttemptTime > 45000L);
                        boolean isStuckLoading = connected && !inWorld && (now - lastLoginAttemptTime > 55000L);

                        if (!isCurrentlyOnline && (isSocketDead || isStuckLoading)) {
                            isCurrentlyOnline = false;
                            isCurrentlyOnlineHolder[0] = false;
                            AvatarModAdapter.pauseTaskControllerCoinTracker();
                            playerNullSince = 0;
                            lastReportedPopupText = null;
                            AvatarModAdapter.resetKeepAliveState();
                            AvatarModAdapter.cancelModAutoReconnect();
                            System.out.println(
                                    "[ACCOUNT_STATUS]: {\"state\":\"disconnected\",\"message\":\"Đang kết nối lại máy chủ sau 20s...\"}");
                            AvatarModAdapter.dismissCurrentDialogOnly();
                            AvatarModAdapter.forceResetNetworkSocket();
                            consecutiveReconnectAttempts++;
                            String shortReason = "Chưa vào được game";
                            boolean reasonChanged = !shortReason.equals(lastReconnectReason);
                            lastReconnectReason = shortReason;
                            if (consecutiveReconnectAttempts == 1) {
                                System.out.println("⚠️ [MẤT KẾT NỐI]: " + shortReason + " -> Tự động kết nối lại sau 20 giây...");
                            } else if (reasonChanged || (consecutiveReconnectAttempts % 5 == 0)) {
                                System.out.println("⏳ [ĐANG THỬ KẾT NỐI LẠI]: Lần thử thứ " + consecutiveReconnectAttempts + " (" + shortReason + ")...");
                            }
                            sleepWithCommandPoll(20000L, stdinLineBuf, persistentAutoHolder, isCurrentlyOnlineHolder);
                            lastLoginAttemptTime = System.currentTimeMillis();
                            AvatarModAdapter.login(customUser, customPass, finalServerId, finalServerName, consecutiveReconnectAttempts > 1);
                            continue;
                        }

                        // 2.3. Áp dụng cấu hình ban đầu sau khi đăng nhập thành công
                        if (connected && inWorld) {
                            if (!initialSetupApplied) {
                                initialSetupApplied = true;
                                String resetOnStart = System.getProperty("avatar.resetOnStart");
                                if ("true".equalsIgnoreCase(resetOnStart)) {
                                    AvatarModAdapter.resetUpThueData();
                                }

                                String initTarget = System.getProperty("avatar.targetCoins");
                                String initDays = System.getProperty("avatar.upDays");
                                if ((initTarget != null && !initTarget.isEmpty())
                                        || (initDays != null && !initDays.isEmpty())) {
                                    int tCoins = 0;
                                    int uDays = 0;
                                    try {
                                        if (initTarget != null)
                                            tCoins = Integer.parseInt(initTarget);
                                    } catch (Exception ignored) {
                                    }
                                    try {
                                        if (initDays != null)
                                            uDays = Integer.parseInt(initDays);
                                    } catch (Exception ignored) {
                                    }
                                    AvatarModAdapter.applyUpThueSetup(tCoins, uDays, false);
                                }

                                initFarmB64 = System.getProperty("avatar.farmSettingsB64");
                                if (initFarmB64 != null && !initFarmB64.isEmpty()) {
                                    try {
                                        byte[] decoded = java.util.Base64.getDecoder().decode(initFarmB64);
                                        AvatarModAdapter.applyFarmSetup(new String(decoded, "UTF-8"));
                                    } catch (Throwable ignored) {
                                    }
                                }

                                initDiamondB64 = System.getProperty("avatar.diamondSettingsB64");
                                if (initDiamondB64 != null && !initDiamondB64.isEmpty()) {
                                    try {
                                        byte[] decoded = java.util.Base64.getDecoder().decode(initDiamondB64);
                                        AvatarModAdapter.applyDiamondSetup(new String(decoded, "UTF-8"));
                                    } catch (Throwable ignored) {
                                    }
                                }
                            }

                            if (!isCurrentlyOnline) {
                                isCurrentlyOnline = true;
                                isCurrentlyOnlineHolder[0] = true;
                                lastReportedPopupText = null;
                                AvatarModAdapter.resetKeepAliveState();
                                String retryNote = (consecutiveReconnectAttempts > 1)
                                        ? (" (sau " + consecutiveReconnectAttempts + " lần thử lại)")
                                        : "";
                                consecutiveReconnectAttempts = 0;
                                lastReconnectReason = "";
                                System.out.println("✅ [ĐĂNG NHẬP THÀNH CÔNG]: Tài khoản [" + customUser
                                        + "] đã kết nối và vào game thành công!" + retryNote);
                                System.out.println(
                                        "[ACCOUNT_STATUS]: {\"state\":\"online\",\"message\":\"Đang Treo Online\",\"isError\":false,\"isMaintenance\":false}");

                                // Chờ nhân vật thực sự sẵn sàng trong RAM (tối đa 12 giây, kiểm tra mỗi 500ms)
                                long waitStart = System.currentTimeMillis();
                                while (System.currentTimeMillis() - waitStart < 12000L) {
                                    if (AvatarModAdapter.isPlayerInWorld()) {
                                        break;
                                    }
                                    Thread.sleep(500);
                                }
                                Thread.sleep(1500); // Chờ thêm 1.5 giây cho map và dữ liệu nạp ổn định

                                // 1. Chuyển map nhanh sang Nông trại (Map ID 25) bằng chức năng của Game Mod
                                AvatarModAdapter.fastSwitchMap(25);

                                // 2. Kích hoạt cơ chế tự động Giữ kết nối có sẵn của Game Mod
                                AvatarModAdapter.enableBuiltinKeepAlive();
                                AvatarModAdapter.cancelModAutoReconnect();
                                if (System.getProperty("avatar.debug") != null) {
                                    System.out.println("🔍 [NET_DEBUG] (after_online): " + AvatarModAdapter.getNetworkDebugInfo());
                                }

                                // 3. Tự động khôi phục Auto đã chạy trước đó sau khi đăng nhập / kết nối lại thành công (CHỈ KHI CHƯA HOÀN THÀNH MỤC TIÊU)
                                if (persistentAutoHolder[0] != null && !persistentAutoHolder[0].trim().isEmpty() && !AvatarModAdapter.isTargetReached()) {
                                    final String toRestore = persistentAutoHolder[0];
                                    final String autoLabel;
                                    if ("farm".equalsIgnoreCase(toRestore)) {
                                        autoLabel = "Auto Nông Trại";
                                    } else if ("diamond".equalsIgnoreCase(toRestore) || "kc".equalsIgnoreCase(toRestore)) {
                                        autoLabel = "Auto Đào Kim Cương";
                                    } else if ("fish".equalsIgnoreCase(toRestore) || "cau_ca".equalsIgnoreCase(toRestore)) {
                                        autoLabel = "Auto Câu Cá";
                                    } else if ("sell_ore".equalsIgnoreCase(toRestore) || "banda".equalsIgnoreCase(toRestore) || "stone".equalsIgnoreCase(toRestore)) {
                                        autoLabel = "Auto Bán Đá";
                                    } else {
                                        autoLabel = toRestore;
                                    }
                                    try {
                                        Thread.sleep(2000); // Chờ chuyển map hoàn tất
                                        if (!AvatarModAdapter.isTargetReached() && persistentAutoHolder[0] != null) {
                                            System.out.println("🔄 [KHÔI PHỤC AUTO]: Đang tự động chạy lại " + autoLabel + " sau khi kết nối lại...");
                                            AvatarModAdapter.startAuto(toRestore);
                                        }
                                    } catch (Throwable ignored) {
                                    }
                                }
                            }
                        }

                        // 2.4. Trích xuất thông tin tài khoản (Số xu, Số lượng, Xu cần up, Tim, Đếm
                        // ngược cày...)
                        AvatarModAdapter.PlayerStats stats = AvatarModAdapter.extractPlayerStats();
                        System.out.println("[PLAYER_STATS]: " + stats.toJson(lastLoginAttemptTime));
                        if (isCurrentlyOnline && !didPostLoginGc && stats.avatarBase64 != null && !stats.avatarBase64.isEmpty()) {
                            didPostLoginGc = true;
                            System.gc();
                        } else if (!isCurrentlyOnline) {
                            didPostLoginGc = false;
                        }

                        // 2.4.1. Kiểm tra trực tiếp biến số liệu nội bộ của Mod xem đã hoàn tất mục
                        // tiêu chưa
                        if (stats.isTargetReached) {
                            isCurrentlyOnline = false;
                            String prefix = getGoalPrefix(stats);
                            String goalMsg = formatGoalMessage(stats);
                            System.out.println(
                                    prefix + " [TỪ SỐ LIỆU MOD]: " + goalMsg + " (Số dư: " + stats.coins + " xu)");
                            System.out.println("[ACCOUNT_STATUS]: {\"state\":\"target_reached\",\"message\":\""
                                    + goalMsg + "\",\"isTargetReached\":true,\"isCompleted\":true}");
                            AvatarModAdapter.stopModAuto();
                            Thread.sleep(2000);
                            System.exit(0);
                            return;
                        }

                        // 2.5. Giám sát trạng thái tiến trình Auto (Auto Farm, Auto Diamond, Auto Fish,
                        // Auto Bán Đá, Auto Baby, Auto Tài Xỉu...)
                        try {
                            AvatarModAdapter.AutoTaskInfo curAutoTask = AvatarModAdapter.getActiveAutoTask();

                            if (lastAutoTask != null && curAutoTask == null) {
                                // 1. TẤT CẢ AUTO KHI HOÀN THÀNH / DỪNG TOÀN BỘ -> CHỈ XÓA & BÁO HOÀN THÀNH KHI
                                // NHÂN VẬT THỰC SỰ ĐANG ONLINE TRONG GAME (tránh báo hoàn thành giả khi rớt mạng)
                                if (isCurrentlyOnline && connected && inWorld) {
                                    if ("farm".equalsIgnoreCase(lastAutoTask.autoType)) {
                                        checkAndLogFarmHarvest();
                                    }
                                    persistentAutoHolder[0] = null;
                                    System.out.println("✅ [AUTO HOÀN THÀNH]: " + lastAutoTask.friendlyName
                                            + " đã hoàn tất toàn bộ công việc!");
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":false,\"status\":\"finished\",\"finished\":true,\"autoType\":\""
                                                    + lastAutoTask.autoType + "\",\"message\":\"Đã hoàn tất "
                                                    + lastAutoTask.friendlyName + "!\"}");
                                }
                            } else if (lastAutoTask == null && curAutoTask != null) {
                                // 2. TẤT CẢ AUTO KHI BẮT ĐẦU CHẠY BAN ĐẦU
                                String autoIcon = "⚡";
                                String at = (curAutoTask.autoType != null) ? curAutoTask.autoType.toLowerCase() : "";
                                String fn = (curAutoTask.friendlyName != null) ? curAutoTask.friendlyName.toLowerCase()
                                        : "";
                                if (at.contains("farm") || fn.contains("farm") || fn.contains("nông")) {
                                    autoIcon = "🌾";
                                } else if (at.contains("fish") || at.contains("cau_ca") || at.contains("cc")
                                        || fn.contains("cá") || fn.contains("câu")) {
                                    autoIcon = "🎣";
                                } else if (at.contains("diamond") || at.contains("kc") || fn.contains("khoáng")
                                        || fn.contains("kim cương")) {
                                    autoIcon = "💎";
                                } else if (at.contains("sell_ore") || at.contains("banda") || at.contains("stone")
                                        || at.contains("bd") || fn.contains("bán đá") || fn.contains("đá")) {
                                    autoIcon = "🪨";
                                } else if (at.contains("baby") || fn.contains("em bé")) {
                                    autoIcon = "👶";
                                } else if (at.contains("event") || at.contains("sk") || fn.contains("sự kiện")) {
                                    autoIcon = "🎉";
                                }
                                System.out.println(autoIcon + " [BẮT ĐẦU CHẠY]: " + curAutoTask.friendlyName);
                                if ("farm".equalsIgnoreCase(curAutoTask.autoType)) {
                                    syncFarmBaselineSilently();
                                }
                                System.out.println(
                                        "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\""
                                                + curAutoTask.autoType + "\",\"parentAutoType\":"
                                                + (curAutoTask.parentAutoType != null
                                                        ? "\"" + curAutoTask.parentAutoType + "\""
                                                        : "null")
                                                + ",\"subTask\":" + curAutoTask.isSubTask + ",\"message\":\"Đang chạy "
                                                + curAutoTask.friendlyName + "...\"}");
                            } else if (lastAutoTask != null && curAutoTask != null
                                    && (!lastAutoTask.className.equals(curAutoTask.className)
                                            || !lastAutoTask.autoType.equals(curAutoTask.autoType))) {
                                // 3. CHUYỂN ĐỔI GIỮA CÁC AUTO / SUB-TASK TRONG QUÁ TRÌNH CHẠY
                                // Chỉ kiểm tra thu hoạch Farm nếu vừa kết thúc Auto Farm
                                if ("farm".equalsIgnoreCase(lastAutoTask.autoType)) {
                                    checkAndLogFarmHarvest();
                                }
                                if ("farm".equalsIgnoreCase(curAutoTask.autoType)) {
                                    syncFarmBaselineSilently();
                                    System.out.println("🌾 [TẠM VỀ FARM]: Đang tạm chuyển sang "
                                            + curAutoTask.friendlyName + " (từ " + lastAutoTask.friendlyName + ")...");
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\"farm\",\"parentAutoType\":\""
                                                    + lastAutoTask.autoType
                                                    + "\",\"subTask\":true,\"message\":\"Đang về chăm farm (từ "
                                                    + lastAutoTask.friendlyName + ")...\"}");
                                } else if ("sell_ore".equalsIgnoreCase(curAutoTask.autoType)
                                        || "banda".equalsIgnoreCase(curAutoTask.autoType)) {
                                    System.out.println("🪨 [TẠM VỀ BÁN ĐÁ]: Rương đầy, đang tạm chuyển sang "
                                            + curAutoTask.friendlyName + " (từ " + lastAutoTask.friendlyName + ")...");
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\"sell_ore\",\"parentAutoType\":\""
                                                    + lastAutoTask.autoType
                                                    + "\",\"subTask\":true,\"message\":\"Đang bán đá (từ "
                                                    + lastAutoTask.friendlyName + ")...\"}");
                                } else if ("baby".equalsIgnoreCase(curAutoTask.autoType)) {
                                    System.out.println("👶 [TẠM VỀ CHĂM EM BÉ]: Đang tạm chuyển sang "
                                            + curAutoTask.friendlyName + " (từ " + lastAutoTask.friendlyName + ")...");
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\"baby\",\"parentAutoType\":\""
                                                    + lastAutoTask.autoType
                                                    + "\",\"subTask\":true,\"message\":\"Đang chăm em bé (từ "
                                                    + lastAutoTask.friendlyName + ")...\"}");
                                } else if ("diamond".equalsIgnoreCase(curAutoTask.autoType)) {
                                    if ("farm".equalsIgnoreCase(lastAutoTask.autoType)) {
                                        String cropHint = AvatarModAdapter.consumeSmartCropHint();
                                        System.out.println("💎 [HOÀN TẤT FARM]: Đã chăm sóc nông trại xong" + cropHint + ", tiếp tục "
                                                + curAutoTask.friendlyName + "!");
                                    } else if ("sell_ore".equalsIgnoreCase(lastAutoTask.autoType)
                                            || "banda".equalsIgnoreCase(lastAutoTask.autoType)) {
                                        System.out.println("💎 [HOÀN TẤT BÁN ĐÁ]: Đã bán đá xong, tiếp tục "
                                                + curAutoTask.friendlyName + "!");
                                    } else if ("baby".equalsIgnoreCase(lastAutoTask.autoType)) {
                                        String cropHint = AvatarModAdapter.consumeSmartCropHint();
                                        System.out.println("💎 [HOÀN TẤT CHĂM EM BÉ]: Đã chăm em bé xong" + cropHint + ", tiếp tục "
                                                + curAutoTask.friendlyName + "!");
                                    } else {
                                        System.out.println(
                                                "💎 [TIẾP TỤC]: Chuyển sang " + curAutoTask.friendlyName + "!");
                                    }
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\"diamond\",\"parentAutoType\":null,\"subTask\":false,\"message\":\"Đang chạy "
                                                    + curAutoTask.friendlyName + "...\"}");
                                } else if ("fish".equalsIgnoreCase(curAutoTask.autoType)) {
                                    if ("farm".equalsIgnoreCase(lastAutoTask.autoType)) {
                                        String cropHint = AvatarModAdapter.consumeSmartCropHint();
                                        System.out.println("🎣 [HOÀN TẤT FARM]: Đã chăm sóc nông trại xong" + cropHint + ", tiếp tục "
                                                + curAutoTask.friendlyName + "!");
                                    } else if ("sell_ore".equalsIgnoreCase(lastAutoTask.autoType)
                                            || "banda".equalsIgnoreCase(lastAutoTask.autoType)) {
                                        System.out.println("🎣 [HOÀN TẤT BÁN ĐÁ]: Đã bán đá xong, tiếp tục "
                                                + curAutoTask.friendlyName + "!");
                                    } else {
                                        System.out.println(
                                                "🎣 [TIẾP TỤC]: Chuyển sang " + curAutoTask.friendlyName + "!");
                                    }
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\"fish\",\"parentAutoType\":null,\"subTask\":false,\"message\":\"Đang chạy "
                                                    + curAutoTask.friendlyName + "...\"}");
                                } else {
                                    System.out.println("⚡ [CHUYỂN AUTO]: " + lastAutoTask.friendlyName + " -> "
                                            + curAutoTask.friendlyName);
                                    System.out.println(
                                            "[AUTO_STATUS]: {\"isRunning\":true,\"status\":\"running\",\"autoType\":\""
                                                    + curAutoTask.autoType + "\",\"parentAutoType\":\""
                                                    + lastAutoTask.autoType + "\",\"subTask\":" + curAutoTask.isSubTask
                                                    + ",\"message\":\"Đang chạy " + curAutoTask.friendlyName
                                                    + "...\"}");
                                }
                            }
                            lastAutoTask = curAutoTask;
                        } catch (Throwable ignored) {
                        }
                    }
                } catch (Exception e) {
                    System.err.println("[GIÁM SÁT LỖI]: " + e.getMessage());
                }
            }
        });
        supervisorThread.setDaemon(true);
        supervisorThread.start();

        // Khởi chạy MicroEmulator Headless
        org.microemu.app.Headless.main(args);
    }
}
