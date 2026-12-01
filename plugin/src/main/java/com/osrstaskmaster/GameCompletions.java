package com.osrstaskmaster;

import java.awt.Color;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads the game's own "you finished something" chat messages (combat tasks, quests, diaries, level-ups,
 * clues, collection log slots) so each one can get a pop-up with no upload and no suggestion list.
 * Pure text in, text out: no client calls.
 */
final class GameCompletions
{
	/** What finished, which is the pop-up's wording and colour, and the kind used to avoid doubles. */
	static final class Popup
	{
		final String kind;
		final String text;
		final Color color;

		Popup(String kind, String text, Color color)
		{
			this.kind = kind;
			this.text = text;
			this.color = color;
		}
	}

	static final String CA = "ca";
	static final String QUEST = "quest";
	static final String DIARY = "diary";
	static final String LEVEL = "level";
	static final String CLUE = "clue";
	static final String CLOG = "clog";

	static final Color LEVEL_COLOR = new Color(0x00E0E0);
	static final Color QUEST_COLOR = new Color(0x66E066);
	static final Color DIARY_COLOR = new Color(0xFF9040);
	static final Color CLUE_COLOR = new Color(0xE0B0FF);
	static final Color CLOG_COLOR = new Color(0xFFD060);

	// "Congratulations, you've completed a medium combat task: You're a wizard (2 points)."
	private static final Pattern COMBAT_TASK = Pattern.compile(
		"Congratulations, you've completed an? (\\w+) combat task: (.+?) \\(\\d+ points?\\)\\.?$");
	// "Congratulations! You've completed a quest: Cook's Assistant"
	private static final Pattern QUEST_DONE = Pattern.compile(
		"Congratulations! You've completed a quest: (.+?)\\.?$");
	// "Congratulations! You have completed all of the hard tasks in the Ardougne area."
	private static final Pattern DIARY_DONE = Pattern.compile(
		"(?:Congratulations!|Well done!) You have completed all of the (\\w+) tasks in the (.+?) area\\.?");
	// "Congratulations, you've just advanced your Attack level. You are now level 50."
	private static final Pattern LEVEL_UP = Pattern.compile(
		"Congratulations, you(?:'ve| have)? just advanced (?:an? |your )(\\w+) level\\. You are now level (\\d+)\\.?");
	// "You have completed 5 Medium Treasure Trails."
	private static final Pattern CLUE_DONE = Pattern.compile(
		"You have completed \\d+ (\\w+) Treasure Trails?\\.?");
	private static final String CLOG_PREFIX = "New item added to your collection log: ";

	private GameCompletions()
	{
	}

	/** The pop-up for a game message (tags already removed), or null if it isn't a completion. */
	static Popup parse(String message)
	{
		if (message == null)
		{
			return null;
		}
		String m = message.trim();
		Matcher ca = COMBAT_TASK.matcher(m);
		if (ca.matches())
		{
			return new Popup(CA, CompletionOverlay.text(ca.group(2)), caColor(ca.group(1)));
		}
		Matcher quest = QUEST_DONE.matcher(m);
		if (quest.matches())
		{
			return new Popup(QUEST, CompletionOverlay.text(quest.group(1)), QUEST_COLOR);
		}
		Matcher diary = DIARY_DONE.matcher(m);
		if (diary.matches())
		{
			return new Popup(DIARY, CompletionOverlay.text(diary.group(2) + " " + cap(diary.group(1)) + " diary"), DIARY_COLOR);
		}
		Matcher level = LEVEL_UP.matcher(m);
		if (level.matches())
		{
			return new Popup(LEVEL, CompletionOverlay.text(level.group(2) + " " + cap(level.group(1))), LEVEL_COLOR);
		}
		Matcher clue = CLUE_DONE.matcher(m);
		if (clue.matches())
		{
			return new Popup(CLUE, CompletionOverlay.text(cap(clue.group(1)) + " clue"), CLUE_COLOR);
		}
		if (m.startsWith(CLOG_PREFIX) && m.length() > CLOG_PREFIX.length())
		{
			String item = m.substring(CLOG_PREFIX.length()).trim();
			return new Popup(CLOG, CompletionOverlay.clipped("New log: " + item) + "!", CLOG_COLOR);
		}
		return null;
	}

	/** Which kind a watched key (see {@link CompletionKeys}) belongs to, or null. */
	static String kindOfKey(String key)
	{
		if (key == null)
		{
			return null;
		}
		if (key.startsWith("ca:") || key.startsWith("cabundle:") || key.startsWith("catier:"))
		{
			return CA;
		}
		if (key.startsWith("quest:"))
		{
			return QUEST;
		}
		if (key.startsWith("diary:"))
		{
			return DIARY;
		}
		if (key.startsWith("lvl:") || key.startsWith("skill:"))
		{
			return LEVEL;
		}
		if (key.startsWith("clogpage:"))
		{
			return CLOG;
		}
		return null;
	}

	/** Combat task tiers each get a colour, cooler for easy and hotter for grandmaster. */
	static Color caColor(String tier)
	{
		switch (tier.toLowerCase(Locale.ROOT))
		{
			case "easy":
				return new Color(0x80C080);
			case "medium":
				return new Color(0x70B0FF);
			case "hard":
				return new Color(0xFFD040);
			case "elite":
				return new Color(0xFF8030);
			case "master":
				return new Color(0xFF5050);
			case "grandmaster":
				return new Color(0xE040FF);
			default:
				return new Color(0xFFFFFF);
		}
	}

	private static String cap(String s)
	{
		return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1).toLowerCase(Locale.ROOT);
	}
}
