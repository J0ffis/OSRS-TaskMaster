package com.osrstaskmaster;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.inject.Inject;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.Client;
import net.runelite.api.EnumComposition;
import net.runelite.api.ItemComposition;
import net.runelite.api.StructComposition;
import net.runelite.api.events.ScriptPreFired;
import net.runelite.api.gameval.InterfaceID;
import net.runelite.api.gameval.VarPlayerID;
import net.runelite.api.gameval.VarbitID;
import net.runelite.api.widgets.Widget;
import net.runelite.client.game.ItemManager;
import net.runelite.client.util.Text;

/**
 * The collection log: what the player has obtained (remembered in {@link ProgressStore} as the
 * log's pages are drawn), the log's full layout (read from the game cache), and the profile's
 * "collectionLog" section built from both. Everything here runs on the client thread. The
 * methods that read the game return whether the saved progress changed, so the plugin knows a
 * new profile is due.
 */
@Slf4j
@Singleton
class CollectionLog
{
	/** Fired once per obtained item when the collection log search is opened: args = [_, itemId, quantity]. */
	static final int SCRIPT_CLOG_ITEM = 4100;
	/** Fired when a collection log page draws its item grid. */
	static final int SCRIPT_CLOG_DRAW_LIST = 2731;
	private static final String[] CLOG_TABS = {"Bosses", "Raids", "Clues", "Minigames", "Other"};
	// Collection log layout in the game cache: tabs enum -> tab struct -> pages enum -> page struct -> items enum.
	private static final int CLOG_TABS_ENUM = 2102;
	private static final int PARAM_CLOG_TAB_PAGES = 683;
	private static final int PARAM_CLOG_PAGE_NAME = 689;
	private static final int PARAM_CLOG_PAGE_ITEMS = 690;

	@Inject private Client client;
	@Inject private ItemManager itemManager;
	@Inject private ProgressStore store;

	/** The page whose kill counts to read again next tick, if they weren't drawn yet. */
	private String clogRetryTitle;
	private Map<String, ProgressStore.Page> clogLayoutCache;
	/** Item names by id: the profile is built often and the log has about 1,700 slots. */
	private final Map<Integer, String> itemNames = new HashMap<>();

	/** Forget the page waiting for a second look (the plugin is stopping). */
	void reset()
	{
		clogRetryTitle = null;
		itemNames.clear();
	}

	/** The game's record for an item (a seam: tests give names without RuneLite's item manager). */
	ItemComposition composition(int id)
	{
		return itemManager.getItemComposition(id);
	}

	/** An item's name, or null when the game has none for it. */
	private String itemName(int id)
	{
		String name = itemNames.get(id);
		if (name == null)
		{
			ItemComposition c = composition(id);
			name = c == null ? null : c.getName();
			if (name != null)
			{
				itemNames.put(id, name);
			}
		}
		return name;
	}

	/** One obtained item from the collection log search. True when it was remembered. */
	boolean onItemScript(ScriptPreFired e)
	{
		if (e.getScriptId() != SCRIPT_CLOG_ITEM || e.getScriptEvent() == null)
		{
			return false;
		}
		Object[] args = e.getScriptEvent().getArguments();
		if (args == null || args.length < 3 || !(args[1] instanceof Integer) || !(args[2] instanceof Integer))
		{
			return false;
		}
		int itemId = (Integer) args[1];
		int qty = (Integer) args[2];
		if (itemId > 0 && qty > 0)
		{
			store.clogItems.put(itemId, qty);
			return true;
		}
		return false;
	}

	/** A page whose kill counts weren't drawn yet when it was read: once more, a tick later. True when counts were found. */
	boolean retryKillCounts()
	{
		if (clogRetryTitle == null)
		{
			return false;
		}
		String title = clogRetryTitle;
		clogRetryTitle = null;
		if (title.equals(clogTitle()) && readClogKillCounts(title) > 0)
		{
			store.save();
			return true;
		}
		return false;
	}

	/** The open page's title: the header's title text, or the header container's first line. */
	private String clogTitle()
	{
		for (int id : new int[]{InterfaceID.Collection.HEADER_TEXT, InterfaceID.Collection.HEADER})
		{
			Widget w = client.getWidget(id);
			if (w == null)
			{
				continue;
			}
			String t = w.getText();
			Widget[] kids = w.getDynamicChildren();
			if ((t == null || Text.removeTags(t).trim().isEmpty()) && kids != null && kids.length > 0)
			{
				t = kids[0].getText();
			}
			t = t == null ? "" : Text.removeTags(t).replace(' ', ' ').trim();
			if (!t.isEmpty())
			{
				return t;
			}
		}
		return "";
	}

	/** Reads the page now on screen: its items and kill counts. True when the saved progress changed. */
	boolean readPage()
	{
		String title = clogTitle();
		if (title.isEmpty())
		{
			log.debug("OSRS TaskMaster: a collection log page was drawn, but its title wasn't found");
			return false;
		}
		// Kill counts first: they don't depend on reading the item tiles below.
		boolean found = readClogKillCounts(title) > 0;
		// The header may be filled in after the item list: try once more next tick.
		clogRetryTitle = found ? null : title;
		Widget[] items = null;
		for (int id : new int[]{InterfaceID.Collection.ITEMS, InterfaceID.Collection.ITEMS_CONTENTS})
		{
			Widget w = client.getWidget(id);
			Widget[] kids = w == null ? null : w.getDynamicChildren();
			if (kids != null && kids.length > 0)
			{
				items = kids;
				break;
			}
		}
		if (items == null)
		{
			if (found)
			{
				store.save();
			}
			return found;
		}
		int tabIdx = client.getVarbitValue(VarbitID.COLLECTION_LAST_TAB);
		ProgressStore.Page page = new ProgressStore.Page();
		page.tab = tabIdx >= 0 && tabIdx < CLOG_TABS.length ? CLOG_TABS[tabIdx] : "Unknown";
		for (Widget w : items)
		{
			int id = w.getItemId();
			if (id <= 0)
			{
				continue;
			}
			page.items.add(id);
			boolean obtained = w.getOpacity() == 0;
			if (obtained)
			{
				store.clogItems.put(id, Math.max(1, w.getItemQuantity()));
			}
			else
			{
				store.clogItems.putIfAbsent(id, 0);
			}
		}
		store.clogPages.put(title, page);
		store.save();
		return true;
	}

	/**
	 * The page header's kill count lines ("Zulrah kills: 87"), so bosses killed before the plugin
	 * was installed get a count without waiting for the next kill message. The lines are children
	 * of the header container (Collection.HEADER: title, "Obtained: x/y", then the counts), not of
	 * its title text (HEADER_TEXT), so both are read, with every kind of child.
	 */
	private int readClogKillCounts(String title)
	{
		List<String> texts = new ArrayList<>();
		for (int id : new int[]{InterfaceID.Collection.HEADER, InterfaceID.Collection.HEADER_TEXT})
		{
			collectAllTexts(client.getWidget(id), texts, 3);
		}
		List<Map.Entry<String, Integer>> found = ClogKillCounts.parseAll(texts, title);
		List<Map.Entry<String, Integer>> changed = new ArrayList<>();
		for (Map.Entry<String, Integer> kc : found)
		{
			if (ClogKillCounts.merge(store.killCounts, kc.getKey(), kc.getValue()))
			{
				changed.add(kc);
			}
		}
		// The game draws a page several times: log only counts that changed. A page with none at all
		// (most non-boss pages) logs its header texts at debug level, for diagnosing new layouts.
		if (!changed.isEmpty())
		{
			log.debug("OSRS TaskMaster: kill counts from the '{}' collection log page: {}", title, changed);
		}
		else if (found.isEmpty() && log.isDebugEnabled())
		{
			List<String> shown = new ArrayList<>();
			for (String t : texts)
			{
				if (t != null && !t.trim().isEmpty())
				{
					shown.add(Text.removeTags(t).replace(' ', ' ').trim());
				}
			}
			log.debug("OSRS TaskMaster: no kill counts in the '{}' collection log header {}", title, shown);
		}
		return found.size();
	}

	/**
	 * Every text under a widget, as the game has it (tags and all, hidden widgets too, nulls
	 * included): its own and its children's of every kind (dynamic, static, nested), down to
	 * `levels` more levels. For the collection log header, whose layout varies by page.
	 * (Compare the Slayer rewards reader in the plugin, which reads only what is shown.)
	 */
	private static void collectAllTexts(Widget w, List<String> out, int levels)
	{
		if (w == null || levels < 0)
		{
			return;
		}
		out.add(w.getText());
		for (Widget[] kids : new Widget[][]{w.getDynamicChildren(), w.getStaticChildren(), w.getNestedChildren()})
		{
			if (kids != null)
			{
				for (Widget k : kids)
				{
					collectAllTexts(k, out, levels - 1);
				}
			}
		}
	}

	/** The profile's "collectionLog" section. */
	Map<String, Object> snapshot()
	{
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("obtained", client.getVarpValue(VarPlayerID.COLLECTION_COUNT));
		out.put("total", client.getVarpValue(VarPlayerID.COLLECTION_COUNT_MAX));
		Map<String, Object> cats = new LinkedHashMap<>();
		cats.put("Bosses", pair(VarPlayerID.COLLECTION_COUNT_BOSSES, VarPlayerID.COLLECTION_COUNT_BOSSES_MAX));
		cats.put("Raids", pair(VarPlayerID.COLLECTION_COUNT_RAIDS, VarPlayerID.COLLECTION_COUNT_RAIDS_MAX));
		cats.put("Clues", pair(VarPlayerID.COLLECTION_COUNT_CLUES, VarPlayerID.COLLECTION_COUNT_CLUES_MAX));
		cats.put("Minigames", pair(VarPlayerID.COLLECTION_COUNT_MINIGAMES, VarPlayerID.COLLECTION_COUNT_MINIGAMES_MAX));
		cats.put("Other", pair(VarPlayerID.COLLECTION_COUNT_OTHER, VarPlayerID.COLLECTION_COUNT_OTHER_MAX));
		out.put("categories", cats);

		// Prefer the full layout from the cache; fall back to pages seen on screen.
		Map<String, ProgressStore.Page> layout = new LinkedHashMap<>(clogLayout());
		store.clogPages.forEach(layout::putIfAbsent);

		// The collection log search sometimes reports an owned item under a variant id (e.g. a
		// Dossier as 30805 while the page lists 30803). Owned ids that aren't on any page are
		// matched to page slots by name instead.
		Set<Integer> layoutIds = new HashSet<>();
		layout.values().forEach(pg -> layoutIds.addAll(pg.items));
		Map<String, Integer> unmatchedByName = new HashMap<>();
		store.clogItems.forEach((id, qty) ->
		{
			if (qty > 0 && !layoutIds.contains(id))
			{
				String known = itemName(id);
				if (known != null)
				{
					unmatchedByName.merge(known.toLowerCase(), qty, Math::max);
				}
			}
		});

		Map<String, Object> pages = new LinkedHashMap<>();
		for (Map.Entry<String, ProgressStore.Page> p : layout.entrySet())
		{
			Map<String, Object> page = new LinkedHashMap<>();
			page.put("tab", p.getValue().tab);
			List<Map<String, Object>> items = new ArrayList<>();
			for (int id : p.getValue().items)
			{
				Map<String, Object> it = new LinkedHashMap<>();
				it.put("id", id);
				String known = itemName(id);
				String name = known == null ? String.valueOf(id) : known;
				it.put("name", name);
				int qty = store.clogItems.getOrDefault(id, 0);
				if (qty <= 0)
				{
					qty = unmatchedByName.getOrDefault(name.toLowerCase(), 0);
				}
				it.put("quantity", qty);
				items.add(it);
			}
			page.put("items", items);
			pages.put(p.getKey(), page);
		}
		out.put("pages", pages);
		Map<String, Integer> obtained = new LinkedHashMap<>();
		store.clogItems.forEach((k, v) -> { if (v > 0) obtained.put(String.valueOf(k), v); });
		out.put("items", obtained);
		return out;
	}

	/** Every collection log page and its items, read from the game cache once per session. */
	private Map<String, ProgressStore.Page> clogLayout()
	{
		if (clogLayoutCache != null && !clogLayoutCache.isEmpty())
		{
			return clogLayoutCache;
		}
		Map<String, ProgressStore.Page> out = new LinkedHashMap<>();
		int itemSlots = 0;
		try
		{
			EnumComposition tabs = client.getEnum(CLOG_TABS_ENUM);
			int[] tabStructs = tabs == null ? new int[0] : tabs.getIntVals();
			for (int t = 0; t < tabStructs.length; t++)
			{
				StructComposition tab = client.getStructComposition(tabStructs[t]);
				EnumComposition pageEnum = tab == null ? null : client.getEnum(tab.getIntValue(PARAM_CLOG_TAB_PAGES));
				if (pageEnum == null)
				{
					continue;
				}
				for (int pageStructId : pageEnum.getIntVals())
				{
					StructComposition ps = client.getStructComposition(pageStructId);
					if (ps == null)
					{
						continue;
					}
					String name = ps.getStringValue(PARAM_CLOG_PAGE_NAME);
					EnumComposition itemEnum = client.getEnum(ps.getIntValue(PARAM_CLOG_PAGE_ITEMS));
					if (name == null || name.isEmpty() || itemEnum == null)
					{
						continue;
					}
					ProgressStore.Page page = new ProgressStore.Page();
					page.tab = t < CLOG_TABS.length ? CLOG_TABS[t] : "Other";
					for (int itemId : itemEnum.getIntVals())
					{
						page.items.add(itemId);
					}
					itemSlots += page.items.size();
					out.put(name, page);
				}
			}
		}
		catch (Exception ex)
		{
			log.warn("OSRS TaskMaster: could not read the collection log layout from cache", ex);
		}
		log.debug("OSRS TaskMaster: read {} collection log pages ({} item slots) from cache", out.size(), itemSlots);
		clogLayoutCache = out;
		return out;
	}

	private Map<String, Integer> pair(int obtainedVarp, int maxVarp)
	{
		Map<String, Integer> m = new LinkedHashMap<>();
		m.put("obtained", client.getVarpValue(obtainedVarp));
		m.put("total", client.getVarpValue(maxVarp));
		return m;
	}
}
