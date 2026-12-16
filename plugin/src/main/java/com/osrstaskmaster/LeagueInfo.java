package com.osrstaskmaster;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import net.runelite.api.Client;
import net.runelite.api.WorldType;
import net.runelite.client.config.RuneScapeProfileType;

/**
 * Leagues are separate accounts on their own worlds. RuneLite already keeps a separate profile
 * (and so a separate TaskMaster upload key) for each, so a league upload never replaces the main
 * account's one: this class only tells the two apart in the profile, and carries the XP multiplier
 * the player set. Client thread for {@link #forProfile}; the rest is plain functions.
 */
final class LeagueInfo
{
	private LeagueInfo()
	{
	}

	/**
	 * {@code {name, xpMultiplier}} for a league, or null on a normal account. {@code multiplier} is
	 * the player's setting (TaskMaster can't read it from the game); out of range counts as none. {@code points}
	 * is the league points earned so far, read from the game.
	 */
	static Map<String, Object> forProfile(Client client, int multiplier, int points)
	{
		RuneScapeProfileType type = currentType(client);
		if (!isLeagueWorld(client, type))
		{
			return null;
		}
		Map<String, Object> league = new LinkedHashMap<>();
		league.put("name", displayName(type.name()));
		league.put("xpMultiplier", clampMultiplier(multiplier));
		league.put("points", Math.max(0, points));
		return league;
	}

	/**
	 * On a league world that RuneLite still files under the main profile (a new league it doesn't
	 * know yet). Uploading then would replace the main account's profile, so the plugin doesn't.
	 */
	static boolean sharesMainProfile(Client client)
	{
		RuneScapeProfileType type = currentType(client);
		return seasonal(client) && type == RuneScapeProfileType.STANDARD;
	}

	private static boolean seasonal(Client client)
	{
		return client.getWorldType() != null && client.getWorldType().contains(WorldType.SEASONAL);
	}

	/** RuneLite's profile type for this login; STANDARD when the world types aren't known. */
	private static RuneScapeProfileType currentType(Client client)
	{
		return client.getWorldType() == null ? RuneScapeProfileType.STANDARD : RuneScapeProfileType.getCurrent(client);
	}

	private static boolean isLeagueWorld(Client client, RuneScapeProfileType type)
	{
		return seasonal(client) || type.name().endsWith("_LEAGUE");
	}

	/** "DEMONIC_PACTS_LEAGUE" -> "Demonic Pacts League"; STANDARD (a league RuneLite doesn't know yet) -> "League". */
	static String displayName(String typeName)
	{
		if (typeName == null || typeName.isEmpty() || "STANDARD".equals(typeName))
		{
			return "League";
		}
		StringBuilder out = new StringBuilder();
		for (String word : typeName.split("_"))
		{
			if (word.isEmpty())
			{
				continue;
			}
			if (out.length() > 0)
			{
				out.append(' ');
			}
			out.append(word.charAt(0)).append(word.substring(1).toLowerCase(Locale.ROOT));
		}
		return out.toString();
	}

	/** The XP multiplier as the website reads it: a whole number 1 to 100, 1 meaning none or not set. */
	static int clampMultiplier(int multiplier)
	{
		return Math.max(1, Math.min(100, multiplier));
	}

	/** Whether a profile (as built by the collector) was taken in a league. */
	static boolean isLeague(Map<String, Object> snap)
	{
		Object player = snap == null ? null : snap.get("player");
		return player instanceof Map && ((Map<?, ?>) player).get("league") instanceof Map;
	}
}
