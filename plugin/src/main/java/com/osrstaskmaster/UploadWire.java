package com.osrstaskmaster;

import com.google.gson.Gson;

/** How an upload looks on the wire: the request body, and the server's "try again in" header. */
final class UploadWire
{
	private UploadWire()
	{
	}

	/**
	 * {"profile": ..., "public": ..., "account": "..."} around profile JSON already made, so the
	 * profile isn't turned into JSON twice. The account tag ({@link UploadKeys#accountTag}) lets the
	 * server keep a public name with the account that owns it. It is only sent for a public
	 * profile or a player on the hiscores (the only cases that show the name): any other upload
	 * carries no "account" at all. "hiscore" is only there, as true, for a player who joined.
	 */
	static String body(Gson gson, String profileJson, boolean isPublic, boolean hiscore, long account)
	{
		String tag = isPublic || hiscore ? ",\"account\":" + gson.toJson(UploadKeys.accountTag(account)) : "";
		return "{\"profile\":" + profileJson + ",\"public\":" + isPublic + (hiscore ? ",\"hiscore\":true" : "") + tag + "}";
	}

	/** Seconds to wait from a reply's Retry-After header: 1 to 120, 30 when it's missing or odd. */
	/**
	 * A 429 asking for this many seconds or fewer is the service's own "uploads 30 s apart" (retry
	 * then); a longer one, or none, means the service is busy (back off).
	 */
	static final int TOO_SOON_MAX_SECONDS = 30;

	static int retryAfterSeconds(String header)
	{
		try
		{
			return Math.max(1, Math.min(120, Integer.parseInt(header == null ? "" : header.trim())));
		}
		catch (NumberFormatException e)
		{
			return 30;
		}
	}
}
