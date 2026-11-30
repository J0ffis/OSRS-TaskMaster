package com.osrstaskmaster;

import java.util.Map;

/** A profile kept for when the player leaves the world, with what's needed to upload it then. */
final class Pending
{
	final Map<String, Object> snap;
	/** This account's upload key, or null when Automatic upload was off. */
	final String key;
	final String profileKey;
	final long account;

	Pending(Map<String, Object> snap, String key, String profileKey, long account)
	{
		this.snap = snap;
		this.key = key;
		this.profileKey = profileKey;
		this.account = account;
	}
}
