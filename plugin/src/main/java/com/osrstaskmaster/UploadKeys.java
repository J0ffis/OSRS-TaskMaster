package com.osrstaskmaster;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/**
 * The two values derived from an account's secret upload key. The server and the website derive
 * the same ones (see sync/src/index.js), so these must not change:
 * <ul>
 * <li>profile id: the read-only link, safe to share;</li>
 * <li>edit token: lets the website save goals; only in the link the panel opens for you.</li>
 * </ul>
 */
final class UploadKeys
{
	private UploadKeys()
	{
	}

	static String deriveId(String key)
	{
		return sha256B64url("tm-id:" + key).substring(0, 22);
	}

	static String deriveEditToken(String key)
	{
		return sha256B64url("tm-edit:" + key).substring(0, 32);
	}

	/**
	 * A one-way tag for an account, so the raw RuneLite account hash never leaves RuneLite. The
	 * server uses it only to tell whether two uploads came from the same account when settling who
	 * may show a public name (it hashes it once more before storing).
	 */
	static String accountTag(long account)
	{
		return sha256B64url("tm-acct-tag:" + account);
	}

	private static String sha256B64url(String text)
	{
		try
		{
			byte[] d = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
			return Base64.getUrlEncoder().withoutPadding().encodeToString(d);
		}
		catch (NoSuchAlgorithmException e)
		{
			throw new IllegalStateException(e);
		}
	}
}
