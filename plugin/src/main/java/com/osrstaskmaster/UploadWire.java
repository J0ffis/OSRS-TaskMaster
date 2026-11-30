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
	 * profile isn't turned into JSON twice. The account lets the server keep a public name with the
	 * account that owns it; the server stores only a hash of it, never the value itself.
	 */
	static String body(Gson gson, String profileJson, boolean isPublic, long account)
	{
		return "{\"profile\":" + profileJson + ",\"public\":" + isPublic + ",\"account\":" + gson.toJson(String.valueOf(account)) + "}";
	}

	/** Seconds to wait from a reply's Retry-After header: 1 to 120, 30 when it's missing or odd. */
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
