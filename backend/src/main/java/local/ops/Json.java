package local.ops;

import java.util.Map;

final class Json {
    private Json() {}
    static String quote(String value) {
        if (value == null) return "null";
        StringBuilder out = new StringBuilder("\"");
        for (char c : value.toCharArray()) {
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default: if (c < 32) out.append(String.format("\\u%04x", (int)c)); else out.append(c);
            }
        }
        return out.append('"').toString();
    }
    static String object(Map<String, ?> values) {
        StringBuilder out = new StringBuilder("{");
        for (Map.Entry<String, ?> entry : values.entrySet()) {
            if (out.length() > 1) out.append(',');
            Object value = entry.getValue();
            out.append(quote(entry.getKey())).append(':');
            out.append(value(value));
        }
        return out.append('}').toString();
    }
    @SuppressWarnings("unchecked")
    static String value(Object value) {
        if (value == null) return "null";
        if (value instanceof Map) return object((Map<String, ?>)value);
        if (value instanceof Iterable) {
            StringBuilder out = new StringBuilder("[");
            for (Object item : (Iterable<?>)value) { if (out.length() > 1) out.append(','); out.append(value(item)); }
            return out.append(']').toString();
        }
        return value instanceof Boolean || value instanceof Number ? String.valueOf(value) : quote(String.valueOf(value));
    }
}
