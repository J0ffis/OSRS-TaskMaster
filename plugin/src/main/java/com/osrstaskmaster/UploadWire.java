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
	 * profile (the only case that needs it): a private upload carries no "account" at all.
	 */
	static String body(Gson gson, String profileJson, boolean isPublic, long account)
	{
		String tag = isPublic ? ",\"account\":" + gson.toJson(UploadKeys.accountTag(account)) : "";
		return "{\"profile\":" + profileJson + ",\"public\":" + isPublic + tag + "}";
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
