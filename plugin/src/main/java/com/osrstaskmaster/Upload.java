package com.osrstaskmaster;

import com.google.gson.Gson;
import java.util.Map;

/**
 * An upload ready to send: built while logged in (the key and the account can't be read once
 * logged out), so it can still go after logging out. The profile is a map nothing changes any
 * more; its JSON is made once, off the client thread.
 */
final class Upload
{
	final String key;
	/** The account's RuneLite profile key, so the upload key can be checked after logging out. */
	final String profileKey;
	final long account;
	final boolean isPublic;
	/** The player joined the hiscores ({@link TaskMasterConfig#hiscore}). */
	final boolean hiscore;
	final Map<String, Object> snap;
	/** The profile as JSON, once made (by publish, or by body()). */
	volatile String profileJson;

	Upload(String key, String profileKey, long account, boolean isPublic, boolean hiscore, Map<String, Object> snap)
	{
		this.key = key;
		this.profileKey = profileKey;
		this.account = account;
		// A league account has the same name as its main account, which keeps the public name.
		this.isPublic = isPublic && !LeagueInfo.isLeague(snap);
		// Leagues have boosted XP and drops, so they aren't on the hiscores.
		this.hiscore = hiscore && !LeagueInfo.isLeague(snap);
		this.snap = snap;
	}

	/** The request body. Off the client thread: it may have to make the profile's JSON. */
	String body(Gson gson)
	{
		String p = profileJson;
		if (p == null)
		{
			profileJson = p = gson.toJson(snap);
		}
		return UploadWire.body(gson, p, isPublic, hiscore, account);
	}
}
