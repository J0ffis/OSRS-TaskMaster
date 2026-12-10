package com.osrstaskmaster;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns the contents of the bank into counts of the allowlisted supply items ({@link SupplyItems})
 * and nothing else: no other item is looked at beyond its name, and no total or value is made.
 * Pure (no RuneLite types), so it is unit-tested without the game.
 */
final class SupplyReader
{
	/** One bank slot: the item's name and how many are held (0 for a placeholder). */
	static final class Stack
	{
		final String name;
		final int quantity;

		Stack(String name, int quantity)
		{
			this.name = name;
			this.quantity = quantity;
		}
	}

	/** "Prayer potion(3)" or "Super ranging (4)": the family and the doses. */
	private static final Pattern DOSES = Pattern.compile("^(.*?)[ ]?\\(([1-4])\\)$");
	/** "Digsite pendant (3)": the item and its charges. */
	private static final Pattern CHARGES = Pattern.compile("^(.*?)[ ]?\\(([1-5])\\)$");

	/**
	 * The counts of the supply items among {@code slots}, by the names in SUPPLY_ITEMS: items held
	 * as is, potions in doses (every dose size of a family added up), charged items one each.
	 * Items not on the list, placeholders and zero counts are left out.
	 */
	static Map<String, Integer> read(List<Stack> slots)
	{
		return read(slots, null);
	}

	/**
	 * As {@link #read(List)}, plus the bank's potion storage: each entry of {@code potionStore} is a
	 * potion (any dose size of it, by item name) and {@code quantity} is the doses stored in total.
	 * Those doses add to the same family as the potions held in the bank itself.
	 */
	static Map<String, Integer> read(List<Stack> slots, List<Stack> potionStore)
	{
		Map<String, Integer> counts = new TreeMap<>();
		if (potionStore != null)
		{
			for (Stack p : potionStore)
			{
				Matcher d = p == null || p.name == null || p.quantity <= 0 ? null : DOSES.matcher(p.name);
				if (d != null && d.matches() && SupplyItems.POTIONS.contains(d.group(1)))
				{
					counts.merge(d.group(1), p.quantity, (a, b) -> (int) Math.min((long) a + b, Integer.MAX_VALUE));
				}
			}
		}
		for (Stack s : slots)
		{
			if (s == null || s.name == null || s.quantity <= 0)
			{
				continue;
			}
			String key = s.name;
			long amount = s.quantity;
			if (!SupplyItems.EXACT.contains(key))
			{
				Matcher d = DOSES.matcher(s.name);
				Matcher c = CHARGES.matcher(s.name);
				if (d.matches() && SupplyItems.POTIONS.contains(d.group(1)))
				{
					key = d.group(1);
					amount = (long) s.quantity * Integer.parseInt(d.group(2));
				}
				else if (c.matches() && SupplyItems.CHARGED.contains(c.group(1)))
				{
					key = c.group(1);
				}
				else
				{
					continue;
				}
			}
			counts.merge(key, (int) Math.min(amount, Integer.MAX_VALUE), (a, b) -> (int) Math.min((long) a + b, Integer.MAX_VALUE));
		}
		return counts;
	}

	private SupplyReader()
	{
	}
}
