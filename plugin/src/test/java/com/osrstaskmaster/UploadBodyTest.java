package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.Test;

public class UploadBodyTest
{
	@Test
	public void theUploadBodyWrapsTheProfileJsonMadeOnce()
	{
		Gson gson = new Gson();
		Map<String, Object> profile = new LinkedHashMap<>();
		profile.put("player", java.util.Collections.singletonMap("name", "Zezima \"Z\""));
		profile.put("questPoints", 300);
		String body = UploadWire.body(gson, gson.toJson(profile), true, false, -1234567890123L);
		// The same as building the whole body as one object.
		Map<String, Object> whole = new LinkedHashMap<>();
		whole.put("profile", profile);
		whole.put("public", true);
		whole.put("account", UploadKeys.accountTag(-1234567890123L));
		assertEquals(new JsonParser().parse(gson.toJson(whole)), new JsonParser().parse(body));
		JsonObject parsed = new JsonParser().parse(body).getAsJsonObject();
		assertEquals("Zezima \"Z\"", parsed.getAsJsonObject("profile").getAsJsonObject("player").get("name").getAsString());
		assertEquals("the account goes as a one-way tag", UploadKeys.accountTag(-1234567890123L), parsed.get("account").getAsString());
		assertFalse("never the raw account hash", body.contains("1234567890123"));
		JsonObject priv = new JsonParser().parse(UploadWire.body(gson, "{}", false, false, 1)).getAsJsonObject();
		assertFalse(priv.get("public").getAsBoolean());
		assertFalse("a private upload carries no account at all", priv.has("account"));
		assertFalse("nor anything about hiscores", priv.has("hiscore"));
		JsonObject joined = new JsonParser().parse(UploadWire.body(gson, "{}", false, true, 42)).getAsJsonObject();
		assertTrue(joined.get("hiscore").getAsBoolean());
		assertFalse("the profile itself stays private", joined.get("public").getAsBoolean());
		assertEquals("the hiscores show the name, so the tag goes too", UploadKeys.accountTag(42), joined.get("account").getAsString());
	}

	@Test
	public void theAccountTagIsStableAndDiffersPerAccount()
	{
		assertEquals(UploadKeys.accountTag(42), UploadKeys.accountTag(42));
		assertFalse(UploadKeys.accountTag(42).equals(UploadKeys.accountTag(43)));
		assertFalse(UploadKeys.accountTag(42).contains("42"));
	}

	@Test
	public void thePluginsOwnChatLinesAreNotGameMessages()
	{
		assertTrue(CompletionAlerts.isOwnChatLine("TaskMaster: Suggestion completed: Fossil Island Notes collection log"));
		assertFalse(CompletionAlerts.isOwnChatLine("New item added to your collection log: Tanzanite fang"));
		assertFalse(CompletionAlerts.isOwnChatLine("Congratulations, you've just advanced your Slayer level."));
		assertFalse(CompletionAlerts.isOwnChatLine(null));
	}
}
