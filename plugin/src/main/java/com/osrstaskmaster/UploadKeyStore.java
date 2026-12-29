package com.osrstaskmaster;

import java.security.SecureRandom;
import java.util.Base64;
import javax.inject.Inject;
import javax.inject.Singleton;
import net.runelite.client.config.ConfigManager;

/**
 * Each OSRS account gets its own secret upload key, kept in that account's RuneLite profile
 * config. The server and the website derive the same two values from it (see
 * {@link UploadKeys} and sync/src/index.js): the profile id (a read-only link, safe to share)
 * and the edit token (lets the website save goals; only in the link the panel opens for you).
 */
@Singleton
class UploadKeyStore
{
	private static final String KEY_UPLOAD = "uploadKey";
	/** The new key of a link reset the server hasn't confirmed yet (see {@link ServerFollowUp}). */
	private static final String KEY_PENDING = "uploadKeyPending";
	/** Which server, profile and hiscores setting it has been told Automatic upload is off for. */
	private static final String KEY_OFF_TOLD = "uploadsOffTold";

	@Inject private ConfigManager configManager;

	/** The RuneLite profile key of the logged-in account (where its upload key lives), or null. */
	String profileKey()
	{
		return configManager.getRSProfileKey();
	}

	/** A new random key. */
	static String newKey()
	{
		byte[] bytes = new byte[32];
		new SecureRandom().nextBytes(bytes);
		return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
	}

	/** This account's upload key, created on first use when {@code create}. Needs a logged-in account. */
	String get(boolean create)
	{
		String key = configManager.getRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD);
		if ((key == null || key.isEmpty()) && create)
		{
			key = newKey();
			configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD, key);
		}
		return key == null || key.isEmpty() ? null : key;
	}

	/** The upload key kept under a RuneLite profile key (readable after logging out too), or null. Any thread. */
	String stored(String profileKey)
	{
		return read(profileKey, KEY_UPLOAD);
	}

	/** The new key of a link reset still waiting for the server's answer, or null. Any thread. */
	String pending(String profileKey)
	{
		return read(profileKey, KEY_PENDING);
	}

	void setPending(String profileKey, String newKey)
	{
		write(profileKey, KEY_PENDING, newKey);
	}

	/** What the server was last told about Automatic upload being off, or null: nothing since the last upload. Any thread. */
	String offTold(String profileKey)
	{
		return read(profileKey, KEY_OFF_TOLD);
	}

	void setOffTold(String profileKey, String told)
	{
		write(profileKey, KEY_OFF_TOLD, told);
	}

	private String read(String profileKey, String name)
	{
		String v = profileKey == null ? null : configManager.getConfiguration(TaskMasterConfig.GROUP, profileKey, name);
		return v == null || v.isEmpty() ? null : v;
	}

	/** Store (or with null, remove) the upload key under a RuneLite profile key. Any thread. */
	void set(String profileKey, String key)
	{
		write(profileKey, KEY_UPLOAD, key);
	}

	private void write(String profileKey, String name, String value)
	{
		if (profileKey == null)
		{
			if (value == null)
			{
				configManager.unsetRSProfileConfiguration(TaskMasterConfig.GROUP, name);
			}
			else
			{
				configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, name, value);
			}
		}
		else if (value == null)
		{
			configManager.unsetConfiguration(TaskMasterConfig.GROUP, profileKey, name);
		}
		else
		{
			configManager.setConfiguration(TaskMasterConfig.GROUP, profileKey, name, value);
		}
	}
}
