package chat.seance.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** The rules test/push/ignore.ts and test/tests/service-worker.ts pin for the service worker. */
public class PushPrefsTest {

    private static final PushPrefs PREFS = PushPrefs.fromJson(
        "{\"markdown\":true,\"muted\":[\"net-1/#busy\",\"net-1/chatty[m]\"]," +
        "\"ignored\":{\"net-1\":[{\"nick\":\"troll\",\"ident\":\"*\",\"hostname\":\"*\"}," +
        "{\"nick\":\"*\",\"ident\":\"~b?t\",\"hostname\":\"*.evil.example\"}]}}"
    );

    private static boolean silenced(String network, String line) {
        return PREFS.silences(network, PushLine.parse(line));
    }

    @Test
    public void aMutedChannelIsSilentHighlightsIncluded() {
        assertTrue(silenced("net-1", ":alice!a@host PRIVMSG #Busy :me: look"));
        assertFalse(silenced("net-1", ":alice!a@host PRIVMSG #busy2 :hello"));
        assertFalse("muted on another network", silenced("net-2", ":alice!a@host PRIVMSG #busy :hello"));
    }

    @Test
    public void aMutedPrivateChatGoesByItsSenderUnderIrcCaseFolding() {
        assertTrue(silenced("net-1", ":Chatty{M}!c@host PRIVMSG me :hello"));
        assertFalse("they still speak elsewhere", silenced("net-1", ":Chatty{M}!c@host PRIVMSG #seance :hello"));
    }

    @Test
    public void anIgnoredSenderIsSilentEverywhereOnTheNetwork() {
        assertTrue(silenced("net-1", ":Troll!t@host PRIVMSG me :hello"));
        assertTrue(silenced("net-1", ":troll!t@host NOTICE #seance :hello"));
        assertFalse(silenced("net-1", ":trolley!t@host PRIVMSG me :hello"));
        assertFalse(silenced("net-2", ":troll!t@host PRIVMSG me :hello"));
    }

    @Test
    public void aMaskMatchesUserAndHostWithWildcards() {
        assertTrue(silenced("net-1", ":any!~bot@a.b.EVIL.example PRIVMSG me :hello"));
        assertFalse("? is exactly one", silenced("net-1", ":any!~boot@a.evil.example PRIVMSG me :hello"));
        assertFalse("a dot is a dot", silenced("net-1", ":any!~bot@a.evilxexample PRIVMSG me :hello"));
    }

    @Test
    public void namesOutsideAsciiAreMutedAndIgnoredToo() {
        PushPrefs prefs = PushPrefs.fromJson(
            "{\"muted\":[\"n/#русский\"],\"ignored\":{\"n\":[{\"nick\":\"\uD83D\uDE00x\",\"ident\":\"*\",\"hostname\":\"*\"}]}}"
        );

        assertTrue(prefs.silences("n", PushLine.parse(":a!a@h PRIVMSG #Русский :hello")));
        assertTrue(prefs.silences("n", PushLine.parse(":\uD83D\uDE00x!a@h PRIVMSG me :hello")));
    }

    @Test
    public void aMessageToAChannelsOpsBelongsToTheChannel() {
        assertTrue(silenced("net-1", ":alice!a@host PRIVMSG @#busy :hello"));
        assertTrue(silenced("net-1", ":alice!a@host PRIVMSG +#busy :hello"));
        assertFalse(silenced("net-1", ":chatty[m]!c@host PRIVMSG @#seance :hello"));
    }

    @Test
    public void aPushWithTheNickAloneMatchesOnlyANickMask() {
        PushLine troll = PushLine.ofPayload("{\"t\":\"msg\",\"from\":\"troll\",\"target\":\"me\",\"text\":\"hi\"}");
        PushLine other = PushLine.ofPayload("{\"t\":\"msg\",\"from\":\"any\",\"target\":\"me\",\"text\":\"hi\"}");

        assertTrue(PREFS.silences("net-1", troll));
        assertFalse(PREFS.silences("net-1", other));
    }

    @Test
    public void wildcardsCountAsThePagesDo() {
        PushPrefs prefs = PushPrefs.fromJson(
            "{\"ignored\":{\"n\":[{\"nick\":\"??x\",\"ident\":\"*\",\"hostname\":\"*.a*.example\"}]}}"
        );

        assertTrue(prefs.ignored("n", "\uD83D\uDE00x", "u", "b.ab.a.example"));
        assertFalse(prefs.ignored("n", "\uD83D\uDE00x", "u", "b.ab.a.example.org"));
        assertFalse(prefs.ignored("n", "ax", "u", "b.a.example"));
    }

    @Test
    public void aChangeLeavesWhatItDoesNotName() throws Exception {
        String troll = ":troll!t@host PRIVMSG me :hello";
        String busy = ":alice!a@host PRIVMSG #busy :hello";
        JSONObject unmuted = new JSONObject("{\"muted\":[]}");
        JSONObject second = new JSONObject("{\"ignored\":{\"net-2\":[{\"nick\":\"troll\",\"ident\":\"*\",\"hostname\":\"*\"}]}}");
        JSONObject forgiven = new JSONObject("{\"ignored\":{\"net-1\":[]}}");

        PushPrefs prefs = PushPrefs.fromJson(PREFS.with(unmuted).toJson());
        assertFalse(prefs.silences("net-1", PushLine.parse(busy)));
        assertTrue(prefs.silences("net-1", PushLine.parse(troll)));

        prefs = PushPrefs.fromJson(PREFS.with(second).with(forgiven).toJson());
        assertTrue(prefs.silences("net-1", PushLine.parse(busy)));
        assertFalse(prefs.silences("net-1", PushLine.parse(troll)));
        assertTrue(prefs.silences("net-2", PushLine.parse(troll)));
    }

    @Test
    public void nothingIsSilencedWithoutReadablePrefs() {
        PushLine line = PushLine.parse(":troll!t@host PRIVMSG #busy :hello");

        for (String json : new String[] { null, "", "not json", "{}", "{\"muted\":1,\"ignored\":{\"net-1\":[{\"nick\":\"troll\"},3]}}" }) {
            assertFalse(String.valueOf(json), PushPrefs.fromJson(json).silences("net-1", line));
        }
    }
}
