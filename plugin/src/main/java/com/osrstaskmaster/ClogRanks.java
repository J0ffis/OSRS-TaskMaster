package com.osrstaskmaster;

/**
 * Collection log ranks: logged items needed for each staff of collection. Same table as
 * CLOG_RANKS in web/knowledge-base.js (OSRS Wiki, Collection log > Ranks, read 2026-11-30); a test
 * keeps the two in step.
 */
final class ClogRanks
{
	static final String[] NAMES = {"Bronze", "Iron", "Steel", "Black", "Mithril", "Adamant", "Rune", "Dragon", "Gilded"};
	static final int[] ITEMS = {100, 300, 500, 700, 900, 1000, 1100, 1200, 1550};

	private ClogRanks()
	{
	}

	/** Items needed for the named rank, or -1 when the name isn't a rank. */
	static int itemsFor(String name)
	{
		for (int i = 0; i < NAMES.length; i++)
		{
			if (NAMES[i].equals(name))
			{
				return ITEMS[i];
			}
		}
		return -1;
	}

	/** The highest rank reached with this many logged items, or null for none yet. */
	static String current(int obtained)
	{
		String name = null;
		for (int i = 0; i < NAMES.length; i++)
		{
			if (obtained >= ITEMS[i])
			{
				name = NAMES[i];
			}
		}
		return name;
	}

	/** The next rank to reach, or null at the top. */
	static String next(int obtained)
	{
		for (int i = 0; i < NAMES.length; i++)
		{
			if (obtained < ITEMS[i])
			{
				return NAMES[i];
			}
		}
		return null;
	}
}
