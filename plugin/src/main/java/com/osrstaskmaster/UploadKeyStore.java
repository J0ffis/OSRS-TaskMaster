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
	/** "Join the hiscores" in the panel. Kept per account, so joining on one never lists another. */
	private static final String KEY_HISCORE = "hiscore";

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
		String k = profileKey == null ? null : configManager.getConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_UPLOAD);
		return k == null || k.isEmpty() ? null : k;
	}

	/** Whether the account under a RuneLite profile key has joined the hiscores (off by default). Any thread. */
	boolean hiscore(String profileKey)
	{
		return profileKey != null && "true".equals(configManager.getConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_HISCORE));
	}

	/** Join or leave the hiscores for the account under a RuneLite profile key. Any thread. */
	void setHiscore(String profileKey, boolean on)
	{
		if (profileKey != null)
		{
			configManager.setConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_HISCORE, String.valueOf(on));
		}
	}

	/** Store (or with null, remove) the upload key under a RuneLite profile key. Any thread. */
	void set(String profileKey, String key)
	{
		if (profileKey == null)
		{
			if (key == null)
			{
				configManager.unsetRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD);
			}
			else
			{
				configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD, key);
			}
		}
		else if (key == null)
		{
			configManager.unsetConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_UPLOAD);
		}
		else
		{
			configManager.setConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_UPLOAD, key);
		}
	}
}
