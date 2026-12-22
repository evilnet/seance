package chat.seance.app;

import java.util.Iterator;
import java.util.Locale;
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
     * These with the page's change: `muted` replaces the list, and each
     * network under `ignored` its own list (an empty one removes it).
     */
    PushPrefs with(JSONObject change) {
        JSONArray nextMuted = change.optJSONArray("muted");
        JSONObject lists = change.optJSONObject("ignored");
        JSONObject nextIgnored = new JSONObject();
        try {
            copyLists(ignored, nextIgnored);
            if (lists != null) {
                copyLists(lists, nextIgnored);
            }
        } catch (JSONException e) {
            return this; // no key here is null
        }
        return new PushPrefs(nextMuted == null ? muted : nextMuted, nextIgnored);
    }

    private static void copyLists(JSONObject from, JSONObject to) throws JSONException {
        for (Iterator<String> networks = from.keys(); networks.hasNext(); ) {
            String network = networks.next();
            JSONArray masks = from.optJSONArray(network);
            if (masks == null || masks.length() == 0) {
                to.remove(network);
            } else {
                to.put(network, masks);
            }
        }
    }

    String toJson() {
        try {
            return new JSONObject().put("muted", muted).put("ignored", ignored).toString();
        } catch (JSONException e) {
            return "{}"; // no value here is a number JSON cannot hold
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

    /**
     * irc/hostmask.ts `compareWithWildcard`: `*` any run, `?` exactly one, any
     * case, no escaping. By UTF-16 unit as there, so an emoji is two `?`.
     */
    private static boolean matches(Object mask, String subject) {
        if (!(mask instanceof String)) {
            return false;
        }
        String pattern = (String) mask;
        int p = 0;
        int s = 0;
        int star = -1; // the last `*`, and where what it covers ends
        int covered = 0;
        while (s < subject.length()) {
            if (p < pattern.length() && pattern.charAt(p) == '*') {
                star = p++;
                covered = s;
            } else if (p < pattern.length() && (pattern.charAt(p) == '?' || sameLetter(pattern.charAt(p), subject.charAt(s)))) {
                p++;
                s++;
            } else if (star != -1) {
                p = star + 1;
                s = ++covered;
            } else {
                return false;
            }
        }
        while (p < pattern.length() && pattern.charAt(p) == '*') {
            p++;
        }
        return p == pattern.length();
    }

    private static boolean sameLetter(char a, char b) {
        return a == b || Character.toUpperCase(a) == Character.toUpperCase(b);
    }
}
