package com.osrstaskmaster;

import com.google.gson.Gson;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.inject.Inject;
import javax.inject.Singleton;
import okhttp3.MediaType;
import okhttp3.Request;
import okhttp3.RequestBody;

/**
 * The upload service's requests (see sync/src/index.js), built here so the address and headers
 * live in one place. Sending them, and what to do with the replies, stays with the plugin. Each
 * builder throws IllegalArgumentException when the address isn't a valid URL.
 */
@Singleton
class UploadApi
{
	private static final MediaType JSON = MediaType.parse("application/json; charset=utf-8");

	@Inject private UploadSettings settings;
	@Inject private Gson gson;

	/** Upload (replace) the profile. Off the client thread: may have to make the profile's JSON. */
	Request putProfile(Upload u)
	{
		return new Request.Builder()
			.url(settings.serverUrl() + "/v1/profile")
			.header("Authorization", "Bearer " + u.key)
			.put(RequestBody.create(JSON, u.body(gson)))
			.build();
	}

	/**
	 * The suggestions the website last saved for this key's profile. The edit token shows it's the owner
	 * asking: without it, supply goals and anything else that comes from the bank counts is left out.
	 */
	Request getPicks(String key)
	{
		return new Request.Builder()
			.url(settings.serverUrl() + "/v1/picks/" + UploadKeys.deriveId(key))
			.header("X-Edit-Token", UploadKeys.deriveEditToken(key))
			.get()
			.build();
	}

	/** Add the goal the website saved with a suggestion. */
	Request addGoal(String key, String pickId)
	{
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("pick", pickId);
		return new Request.Builder()
			.url(settings.serverUrl() + "/v1/goals/" + UploadKeys.deriveId(key))
			.header("X-Edit-Token", UploadKeys.deriveEditToken(key))
			.post(RequestBody.create(JSON, gson.toJson(body)))
			.build();
	}

	/** Move the profile, goals and picks to a new key. */
	Request rotate(String oldKey, String newKey)
	{
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("newKey", newKey);
		return new Request.Builder()
			.url(settings.serverUrl() + "/v1/profile/rotate")
			.header("Authorization", "Bearer " + oldKey)
			.post(RequestBody.create(JSON, gson.toJson(body)))
			.build();
	}

	/** Automatic upload is off: take the public page down and delete the bank counts; without {@code hiscore}, the name comes off the hiscores too. */
	Request switchedOff(String key, boolean hiscore)
	{
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("hiscore", hiscore);
		return new Request.Builder()
			.url(settings.serverUrl() + "/v1/profile/off")
			.header("Authorization", "Bearer " + key)
			.post(RequestBody.create(JSON, gson.toJson(body)))
			.build();
	}

	/** Delete everything uploaded under this key. */
	Request delete(String key)
	{
		return new Request.Builder().url(settings.serverUrl() + "/v1/profile").header("Authorization", "Bearer " + key).delete().build();
	}

	/** A reply's JSON object, or an empty map when it isn't one. */
	Map<?, ?> parse(String json)
	{
		try
		{
			Map<?, ?> m = gson.fromJson(json, Map.class);
			return m == null ? Collections.emptyMap() : m;
		}
		catch (RuntimeException ex)
		{
			return Collections.emptyMap();
		}
	}
}
