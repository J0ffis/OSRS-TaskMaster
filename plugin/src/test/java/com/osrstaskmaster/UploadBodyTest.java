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
		String body = TaskMasterPlugin.uploadBody(gson, gson.toJson(profile), true, -1234567890123L);
		// The same as building the whole body as one object.
		Map<String, Object> whole = new LinkedHashMap<>();
		whole.put("profile", profile);
		whole.put("public", true);
		whole.put("account", "-1234567890123");
		assertEquals(new JsonParser().parse(gson.toJson(whole)), new JsonParser().parse(body));
		JsonObject parsed = new JsonParser().parse(body).getAsJsonObject();
		assertEquals("Zezima \"Z\"", parsed.getAsJsonObject("profile").getAsJsonObject("player").get("name").getAsString());
		assertEquals("the account goes as text", "-1234567890123", parsed.get("account").getAsString());
		assertFalse(new JsonParser().parse(TaskMasterPlugin.uploadBody(gson, "{}", false, 1)).getAsJsonObject().get("public").getAsBoolean());
	}

	@Test
	public void thePluginsOwnChatLinesAreNotGameMessages()
	{
		assertTrue(TaskMasterPlugin.isOwnChatLine("TaskMaster: Suggestion completed: Fossil Island Notes collection log"));
		assertFalse(TaskMasterPlugin.isOwnChatLine("New item added to your collection log: Tanzanite fang"));
		assertFalse(TaskMasterPlugin.isOwnChatLine("Congratulations, you've just advanced your Slayer level."));
		assertFalse(TaskMasterPlugin.isOwnChatLine(null));
	}
}
