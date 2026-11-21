package local.ops;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.*;
import java.text.SimpleDateFormat;
import java.util.*;

final class Database {
    private final String url, user, password;
    final boolean configured;
    private volatile String message;
    Database(Path root) throws IOException {
        Properties p = new Properties();
        Path file = root.resolve("backend/config.properties");
        if (Files.exists(file)) try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) { p.load(reader); }
        String secret = System.getenv("MYSQL_PASSWORD");
        password = secret != null ? secret : p.getProperty("db.password", "__SET_PASSWORD__");
        configured = !password.equals("__SET_PASSWORD__");
        user = p.getProperty("db.user", "root");
        String host = p.getProperty("db.host", "127.0.0.1");
        String port = p.getProperty("db.port", "3306");
        String name = p.getProperty("db.name", "hello_world");
        if (!host.matches("[a-zA-Z0-9.:-]+") || !port.matches("[0-9]{1,5}") || !name.matches("[a-zA-Z0-9_]+")) throw new IOException("数据库配置格式无效。");
        url = "jdbc:mysql://" + host + ":" + port + "/" + name + "?useUnicode=true&characterEncoding=UTF-8&serverTimezone=Asia/Tokyo&connectTimeout=3000&socketTimeout=5000";
        message = configured ? "等待连接数据库。" : "请在 backend/config.properties 中填写 MySQL 密码，或设置 MYSQL_PASSWORD 后重启。";
    }
    private Connection connection() throws SQLException {
        if (!configured) throw new SQLException(message);
        return DriverManager.getConnection(url, user, password);
    }
    boolean check() {
        if (!configured) return false;
        try (Connection c = connection(); Statement s = c.createStatement(); ResultSet rs = s.executeQuery("SELECT 1")) { boolean ok = rs.next(); message = ok ? "数据库已连接。" : "数据库响应异常。"; return ok; }
        catch (SQLException ex) { message = "MySQL 连接失败：" + ex.getMessage(); return false; }
    }
    String message() { return message; }
    private static void schema(Connection c) throws SQLException {
        try (Statement s = c.createStatement()) {
            s.executeUpdate("CREATE TABLE IF NOT EXISTS ops_operation_log (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, session_id VARCHAR(36) NOT NULL, file_name VARCHAR(512) NOT NULL, action VARCHAR(20) NOT NULL, status VARCHAR(20) NOT NULL, output_path TEXT NULL, message TEXT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ops_created_at(created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        }
    }
    String record(Session session, String action, String status, String path, String detail) {
        if (!configured) return "数据库未配置，本次操作未写入记录。";
        try (Connection c = connection()) {
            schema(c);
            try (PreparedStatement s = c.prepareStatement("INSERT INTO ops_operation_log(session_id,file_name,action,status,output_path,message) VALUES(?,?,?,?,?,?)")) {
                s.setString(1, session.id); s.setString(2, session.name == null ? "" : session.name); s.setString(3, action); s.setString(4, status); s.setString(5, path); s.setString(6, detail); s.executeUpdate();
            }
            message = "数据库已连接。"; return null;
        } catch (SQLException ex) { message = "操作记录保存失败：" + ex.getMessage(); return "文件操作已完成，但数据库记录保存失败，请检查数据库连接。"; }
    }
    List<Map<String, Object>> history() throws SQLException {
        List<Map<String, Object>> rows = new ArrayList<>();
        try (Connection c = connection()) {
            schema(c);
            try (PreparedStatement s = c.prepareStatement("SELECT id,file_name,action,status,output_path,message,created_at FROM ops_operation_log ORDER BY id DESC LIMIT 50"); ResultSet rs = s.executeQuery()) {
                SimpleDateFormat formatter = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss"); formatter.setTimeZone(TimeZone.getTimeZone("Asia/Tokyo"));
                while (rs.next()) rows.add(OpsServer.map("id", rs.getLong(1), "fileName", rs.getString(2), "action", rs.getString(3), "status", rs.getString(4), "outputPath", rs.getString(5), "message", rs.getString(6), "createdAt", formatter.format(rs.getTimestamp(7))));
            }
        }
        return rows;
    }
}
