package chat.seance.app;

import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Whom and what the user silenced, as the page mirrors it
 * (client/js/push-prefs.ts, NativePush `prefs`): `muted`, a list of
 * `<network uuid>/<name>`, and `ignored`, a list of `{nick, ident, hostname}`
 * masks per network uuid. The service worker reads the same object from
 * IndexedDB, which nothing outside the WebView can. Missing or unreadable,
 * nothing is muted and nobody ignored. Plain Java, so the JVM test runs it;
 * {@link PushService} keeps it in SharedPreferences.
 */
final class PushPrefs {

    private final JSONArray muted;
    private final JSONObject ignored;

    private PushPrefs(JSONArray muted, JSONObject ignored) {
        this.muted = muted == null ? new JSONArray() : muted;
        this.ignored = ignored == null ? new JSONObject() : ignored;
    }

    static PushPrefs fromJson(String json) {
        if (json == null) {
            return new PushPrefs(null, null);
        }
        try {
            JSONObject prefs = new JSONObject(json);
            return new PushPrefs(prefs.optJSONArray("muted"), prefs.optJSONObject("ignored"));
        } catch (JSONException e) {
            return new PushPrefs(null, null);
        }
    }

    /**
     * Whether a push for `line` shows nothing. The service worker still shows
     * a quiet card for a muted conversation, because a browser counts pushes
     * that show none; UnifiedPush does not, and the page shows none either.
     */
    boolean silences(String network, PushLine line) {
        return muted(network, line.conversation()) || ignored(network, line.nick, line.user, line.host);
    }

    /** Lowered as the page's keys are (mute.ts `mutedKey`, every script), then under IRC's case folding. */
    private static String muteKey(String key) {
        return PushLine.foldName(key.toLowerCase(Locale.ROOT));
    }

    /** A conversation muted on this device. */
    boolean muted(String network, String conversation) {
        String key = muteKey(network + "/" + conversation);
        for (int i = 0; i < muted.length(); i++) {
            if (muted.opt(i) instanceof String && muteKey(muted.optString(i)).equals(key)) {
                return true;
            }
        }
        return false;
    }

    /**
     * A sender on the network's ignore list (push/ignore.ts `ignoredSender`).
     * A push that carries the nick alone has "" for user and host, which only
     * a mask with `*` there matches.
     */
    boolean ignored(String network, String nick, String user, String host) {
        JSONArray masks = ignored.optJSONArray(network);
        if (masks == null || nick.isEmpty()) {
            return false;
        }
        for (int i = 0; i < masks.length(); i++) {
            JSONObject mask = masks.optJSONObject(i);
            if (
                mask != null &&
                matches(mask.opt("nick"), nick) &&
                matches(mask.opt("ident"), user) &&
                matches(mask.opt("hostname"), host)
            ) {
                return true;
            }
        }
        return false;
    }

    /** irc/hostmask.ts `compareWithWildcard`: `*` any run, `?` exactly one, any case, no escaping. */
    private static boolean matches(Object pattern, String subject) {
        if (!(pattern instanceof String)) {
            return false;
        }
        StringBuilder regex = new StringBuilder();
        // By code point: half of an emoji matches nothing.
        ((String) pattern).codePoints().forEach(c ->
            regex.append(c == '*' ? ".*" : c == '?' ? "." : Pattern.quote(new String(Character.toChars(c))))
        );
        int flags = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE | Pattern.DOTALL;
        return Pattern.compile(regex.toString(), flags).matcher(subject).matches();
    }
}
