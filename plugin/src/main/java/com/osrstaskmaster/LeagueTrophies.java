package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.inject.Inject;
import javax.inject.Singleton;
import net.runelite.api.Client;
import net.runelite.api.gameval.InterfaceID;
import net.runelite.api.widgets.Widget;
import net.runelite.client.config.ConfigManager;

/**
 * Which league trophies this account owns, read from the game's own League Trophies screen (the
 * League Hall in the player's house) whenever the player opens it. The game lists every trophy
 * of every league and hides the ones the account doesn't have, so a trophy that is shown is one
 * the account earned: it can't be claimed, and nothing is typed in. The highest tier per league
 * is kept in RuneLite's config under the account hash (kept locally only, never uploaded) and goes
 * into the profile as {@code leagueTrophies}, so the badges can come from it later.
 */
@Singleton
class LeagueTrophies
{
	/** The trophy tiers, lowest first. */
	static final List<String> TIERS = Arrays.asList("bronze", "iron", "steel", "mithril", "adamant", "rune", "dragon");

	private static final String KEY_PREFIX = "leagueTrophies.";
	/** "<col=ff9040>Trailblazer reloaded dragon trophy" once the colour tag is gone. */
	private static final Pattern NAME = Pattern.compile("^(.+) (" + String.join("|", TIERS) + ") trophy$");

	@Inject private ConfigManager configManager;
	@Inject private Gson gson;

	/** Whether this opening of the screen has been read already. */
	private boolean readThisOpening;

	/**
	 * Every game tick, on the client thread: reads the screen once each time it opens and has
	 * filled in. True when that added something new to what is saved for this account.
	 */
	boolean tick(Client client)
	{
		Widget items = client.getWidget(InterfaceID.LeagueTrophies.ITEMS);
		if (items == null || items.isHidden())
		{
			readThisOpening = false; // closed: read again the next time it opens
			return false;
		}
		if (readThisOpening)
		{
			return false;
		}
		Widget[] kids = items.getDynamicChildren();
		if (kids == null || kids.length == 0)
		{
			return false; // still filling in
		}
		readThisOpening = true;
		Map<String, Integer> seen = new LinkedHashMap<>();
		for (Widget w : kids)
		{
			if (w != null && !w.isSelfHidden() && w.getItemId() > 0)
			{
				note(seen, w.getName());
			}
		}
		return save(client.getAccountHash(), seen);
	}

	/** The saved highest tier per league as profile rows, or null when there are none. */
	List<Map<String, Object>> forProfile(long account)
	{
		return rows(gson, configManager.getConfiguration(TaskMasterConfig.GROUP, KEY_PREFIX + account));
	}

	private boolean save(long account, Map<String, Integer> seen)
	{
		if (seen.isEmpty())
		{
			return false;
		}
		String key = KEY_PREFIX + account;
		String json = configManager.getConfiguration(TaskMasterConfig.GROUP, key);
		String merged = merge(gson, json, seen);
		if (merged.equals(json))
		{
			return false;
		}
		configManager.setConfiguration(TaskMasterConfig.GROUP, key, merged);
		return true;
	}

	/** Adds one trophy's name to {@code seen} (league name to highest tier index); names that aren't a trophy are ignored. */
	static void note(Map<String, Integer> seen, String widgetName)
	{
		String[] parsed = parse(widgetName);
		if (parsed != null)
		{
			seen.merge(parsed[0], TIERS.indexOf(parsed[1]), Math::max);
		}
	}

	/** {league, tier} from a trophy's name ("<col=ff9040>Raging echoes rune trophy" gives "Raging Echoes", "rune"), or null. */
	static String[] parse(String widgetName)
	{
		if (widgetName == null)
		{
			return null;
		}
		Matcher m = NAME.matcher(widgetName.replaceAll("<[^>]*>", "").trim().toLowerCase(Locale.ROOT));
		if (!m.matches())
		{
			return null;
		}
		StringBuilder league = new StringBuilder();
		for (String word : m.group(1).split(" "))
		{
			if (!word.isEmpty())
			{
				league.append(league.length() > 0 ? " " : "").append(Character.toUpperCase(word.charAt(0))).append(word.substring(1));
			}
		}
		return new String[]{league.toString(), m.group(2)};
	}

	/** The saved JSON with {@code seen} merged in as a maximum per league (a tier never goes down). */
	static String merge(Gson gson, String savedJson, Map<String, Integer> seen)
	{
		Map<String, Integer> saved = parse(gson, savedJson);
		for (Map.Entry<String, Integer> e : seen.entrySet())
		{
			saved.merge(e.getKey(), e.getValue(), Math::max);
		}
		return gson.toJson(saved);
	}

	/** Profile rows {@code {league, tier}}, or null when nothing is saved. */
	static List<Map<String, Object>> rows(Gson gson, String savedJson)
	{
		Map<String, Integer> saved = parse(gson, savedJson);
		List<Map<String, Object>> out = new ArrayList<>();
		for (Map.Entry<String, Integer> e : saved.entrySet())
		{
			if (e.getValue() != null && e.getValue() >= 0 && e.getValue() < TIERS.size())
			{
				Map<String, Object> row = new LinkedHashMap<>();
				row.put("league", e.getKey());
				row.put("tier", TIERS.get(e.getValue()));
				out.add(row);
			}
		}
		return out.isEmpty() ? null : out;
	}

	private static Map<String, Integer> parse(Gson gson, String json)
	{
		if (json == null || json.isEmpty())
		{
			return new LinkedHashMap<>();
		}
		try
		{
			Map<String, Integer> m = gson.fromJson(json, new TypeToken<LinkedHashMap<String, Integer>>() { }.getType());
			return m == null ? new LinkedHashMap<>() : m;
		}
		catch (RuntimeException e)
		{
			return new LinkedHashMap<>(); // unreadable: start again from the next reading
		}
	}
}
