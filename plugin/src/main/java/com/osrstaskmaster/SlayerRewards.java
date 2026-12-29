package com.osrstaskmaster;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.inject.Inject;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.Client;
import net.runelite.api.gameval.InterfaceID;
import net.runelite.api.gameval.VarPlayerID;
import net.runelite.api.widgets.Widget;
import net.runelite.client.util.Text;

/** Reads the stored Slayer task off the Slayer rewards interface. Client thread only. */
@Slf4j
@Singleton
class SlayerRewards
{
	private static final Pattern ASSIGNMENT = Pattern.compile("(\\d[\\d,]*)\\s*x\\s+(.+)");

	@Inject private Client client;
	@Inject private SnapshotCollector collector;
	@Inject private ProgressStore store;

	private List<String> lastRewardTexts;

	/**
	 * The stored task's creature and amount never reach the client as varps; the game only shows
	 * them on the Tasks tab of the Slayer rewards interface. While it's open, remember them.
	 */
	boolean read()
	{
		if (client.getWidget(InterfaceID.SLAYER_REWARDS, 0) == null)
		{
			return false;
		}
		Set<String> seen = new LinkedHashSet<>();
		for (int c = 0; c < 256; c++)
		{
			collectShownTexts(client.getWidget(InterfaceID.SLAYER_REWARDS, c), seen, 0);
		}
		List<String> texts = new ArrayList<>(seen);
		if (texts.equals(lastRewardTexts))
		{
			return false;
		}
		lastRewardTexts = texts;

		int storedVarp = client.getVarpValue(VarPlayerID.SLAYER_STORED_VARP);
		if (storedVarp == 0)
		{
			return false;
		}
		// The Tasks tab lists assignments as "37 x Rockslugs", the current one first and the stored
		// one after it, with no label telling them apart. Drop the line matching the current task.
		// Skip the current task's line by its creature name: the kill count can be out of step with
		// the screen for a moment, which once let the current task be saved as the stored one.
		String current = collector.currentSlayerTaskName();
		for (String text : texts)
		{
			Matcher m = ASSIGNMENT.matcher(text);
			if (!m.matches())
			{
				continue;
			}
			int amount = Integer.parseInt(m.group(1).replace(",", ""));
			if (current == null ? client.getVarpValue(VarPlayerID.SLAYER_COUNT) > 0 : m.group(2).trim().equalsIgnoreCase(current))
			{
				// Current task (or one we can't tell apart from it yet): not the stored one.
				continue;
			}
			ProgressStore.StoredTask st = new ProgressStore.StoredTask();
			st.name = m.group(2).trim();
			st.amount = amount;
			st.varp = storedVarp;
			store.storedSlayer = st;
			store.save();
			log.debug("OSRS TaskMaster: stored Slayer task is {} x {}", st.amount, st.name);
			return true;
		}
		return false;
	}

	/**
	 * The texts a player can see under a widget, cleaned up (tags removed, plain spaces, no empty
	 * ones, each once): its own and its dynamic and nested children's, skipping hidden widgets, at
	 * most 6 levels below where {@code depth} starts. For the Slayer rewards Tasks tab.
	 * (Compare CollectionLog, which reads everything, hidden or not.)
	 */
	private static void collectShownTexts(Widget w, Set<String> out, int depth)
	{
		if (w == null || w.isHidden() || depth > 6)
		{
			return;
		}
		String t = w.getText();
		if (t != null)
		{
			// The game draws many spaces as non-breaking ones.
			t = Text.removeTags(t.replace("<br>", " ")).replace(' ', ' ').trim();
			if (!t.isEmpty())
			{
				out.add(t);
			}
		}
		for (Widget[] kids : new Widget[][]{w.getDynamicChildren(), w.getNestedChildren()})
		{
			if (kids != null)
			{
				for (Widget k : kids)
				{
					collectShownTexts(k, out, depth + 1);
				}
			}
		}
	}
}
