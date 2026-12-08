package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.runelite.api.Client;
import net.runelite.api.EnumComposition;
import net.runelite.api.ItemComposition;
import net.runelite.api.ScriptEvent;
import net.runelite.api.StructComposition;
import net.runelite.api.events.ScriptPreFired;
import net.runelite.api.gameval.InterfaceID;
import net.runelite.api.gameval.VarPlayerID;
import net.runelite.api.gameval.VarbitID;
import net.runelite.api.widgets.Widget;
import org.junit.Test;

/**
 * The collection log reader: items remembered from the log search, the page on screen (items,
 * tab, kill counts), and the profile's "collectionLog" section built from the game's layout.
 * The game is a stand-in client whose widgets, varps and cache records the test fills in.
 */
public class CollectionLogTest
{
	// The game cache's ids for the log's layout (the same numbers CollectionLog reads).
	private static final int TABS_ENUM = 2102;
	private static final int PARAM_TAB_PAGES = 683;
	private static final int PARAM_PAGE_NAME = 689;
	private static final int PARAM_PAGE_ITEMS = 690;

	/** The game, as far as the collection log reader looks at it. */
	private static final class Game
	{
		final Map<Integer, Widget> widgets = new HashMap<>();
		final Map<Integer, Integer> varbits = new HashMap<>();
		final Map<Integer, Integer> varps = new HashMap<>();
		final Map<Integer, int[]> enums = new HashMap<>();
		final Map<Integer, Map<Integer, Object>> structs = new HashMap<>();
		boolean cacheBroken;

		Client client()
		{
			return (Client) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[]{Client.class}, (p, m, a) ->
			{
				switch (m.getName())
				{
					case "getWidget":
						return widgets.get((Integer) a[0]);
					case "getVarbitValue":
						return varbits.getOrDefault((Integer) a[0], 0);
					case "getVarpValue":
						return varps.getOrDefault((Integer) a[0], 0);
					case "getEnum":
						if (cacheBroken)
						{
							throw new IllegalStateException("cache not loaded");
						}
						int[] vals = enums.get((Integer) a[0]);
						return vals == null ? null : enumOf(vals);
					case "getStructComposition":
						Map<Integer, Object> s = structs.get((Integer) a[0]);
						return s == null ? null : structOf(s);
					default:
						return m.getReturnType() == int.class ? (Object) 0 : m.getReturnType() == boolean.class ? (Object) false : null;
				}
			});
		}
	}

	private static EnumComposition enumOf(int[] vals)
	{
		return (EnumComposition) Proxy.newProxyInstance(CollectionLogTest.class.getClassLoader(), new Class<?>[]{EnumComposition.class},
			(p, m, a) -> m.getName().equals("getIntVals") ? vals : null);
	}

	private static StructComposition structOf(Map<Integer, Object> params)
	{
		return (StructComposition) Proxy.newProxyInstance(CollectionLogTest.class.getClassLoader(), new Class<?>[]{StructComposition.class},
			(p, m, a) ->
			{
				switch (m.getName())
				{
					case "getIntValue":
						return params.getOrDefault((Integer) a[0], 0);
					case "getStringValue":
						return params.get((Integer) a[0]);
					default:
						return null;
				}
			});
	}

	private static Widget widget(String text, Widget... children)
	{
		return widget(text, 0, 0, 0, children);
	}

	private static Widget widget(String text, int itemId, int opacity, int quantity, Widget... children)
	{
		return (Widget) Proxy.newProxyInstance(CollectionLogTest.class.getClassLoader(), new Class<?>[]{Widget.class}, (p, m, a) ->
		{
			switch (m.getName())
			{
				case "getText":
					return text;
				case "getDynamicChildren":
					return children.length == 0 ? null : children;
				case "getItemId":
					return itemId;
				case "getOpacity":
					return opacity;
				case "getItemQuantity":
					return quantity;
				default:
					return m.getReturnType() == int.class ? (Object) 0 : m.getReturnType() == boolean.class ? (Object) false : null;
			}
		});
	}

	/** A collection log item tile: obtained tiles are drawn fully opaque (opacity 0). */
	private static Widget tile(int itemId, boolean obtained, int quantity)
	{
		return widget("", itemId, obtained ? 0 : 150, quantity);
	}

	private static final class Log extends CollectionLog
	{
		final Map<Integer, String> names = new HashMap<>();
		final List<Integer> lookups = new ArrayList<>();

		@Override
		ItemComposition composition(int id)
		{
			lookups.add(id);
			String name = names.get(id);
			return name == null ? null : (ItemComposition) Proxy.newProxyInstance(CollectionLogTest.class.getClassLoader(),
				new Class<?>[]{ItemComposition.class}, (p, m, a) -> m.getName().equals("getName") ? name : null);
		}
	}

	private static final class Store extends ProgressStore
	{
		int saves;

		@Override
		public void save()
		{
			saves++;
		}
	}

	private static Log log(Game game, Store store)
	{
		Log l = new Log();
		UploadFakes.inject(l, "client", game.client());
		UploadFakes.inject(l, "store", store);
		return l;
	}

	private static ScriptPreFired itemScript(int scriptId, Object... args)
	{
		ScriptPreFired e = new ScriptPreFired(scriptId);
		e.setScriptEvent((ScriptEvent) Proxy.newProxyInstance(CollectionLogTest.class.getClassLoader(), new Class<?>[]{ScriptEvent.class},
			(p, m, a) -> m.getName().equals("getArguments") ? args : null));
		return e;
	}

	// ---- The log search ------------------------------------------------------------------------

	@Test
	public void anObtainedItemFromTheLogSearchIsRemembered()
	{
		Store store = new Store();
		Log l = log(new Game(), store);
		assertTrue(l.onItemScript(itemScript(CollectionLog.SCRIPT_CLOG_ITEM, 0, 4151, 2)));
		assertEquals(Integer.valueOf(2), store.clogItems.get(4151));
	}

	@Test
	public void otherScriptsAndOddArgumentsAreIgnored()
	{
		Store store = new Store();
		Log l = log(new Game(), store);
		assertFalse("another script", l.onItemScript(itemScript(1234, 0, 4151, 2)));
		assertFalse("too few arguments", l.onItemScript(itemScript(CollectionLog.SCRIPT_CLOG_ITEM, 0, 4151)));
		assertFalse("not numbers", l.onItemScript(itemScript(CollectionLog.SCRIPT_CLOG_ITEM, 0, "4151", 2)));
		assertFalse("no item", l.onItemScript(itemScript(CollectionLog.SCRIPT_CLOG_ITEM, 0, 0, 2)));
		assertFalse("none obtained", l.onItemScript(itemScript(CollectionLog.SCRIPT_CLOG_ITEM, 0, 4151, 0)));
		assertFalse("no event", l.onItemScript(new ScriptPreFired(CollectionLog.SCRIPT_CLOG_ITEM)));
		assertTrue(store.clogItems.isEmpty());
	}

	// ---- A page on screen -----------------------------------------------------------------------

	@Test
	public void aPageOnScreenRemembersItsItemsTabAndWhichAreObtained()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("<col=ff981f>Zulrah</col>"));
		game.widgets.put(InterfaceID.Collection.ITEMS, widget("", tile(12922, true, 1), tile(12921, false, 0), tile(0, true, 1)));
		game.varbits.put(VarbitID.COLLECTION_LAST_TAB, 0);
		Store store = new Store();
		Log l = log(game, store);

		assertTrue(l.readPage());
		assertEquals(Integer.valueOf(1), store.clogItems.get(12922));
		assertEquals("seen but not obtained", Integer.valueOf(0), store.clogItems.get(12921));
		assertFalse("an empty tile is no item", store.clogItems.containsKey(0));
		ProgressStore.Page page = store.clogPages.get("Zulrah");
		assertEquals("Bosses", page.tab);
		assertEquals(Arrays.asList(12922, 12921), page.items);
		assertEquals(1, store.saves);
	}

	@Test
	public void anItemSeenObtainedBeforeIsNotMarkedMissingByAPageThatDrawsItDim()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("Zulrah"));
		game.widgets.put(InterfaceID.Collection.ITEMS, widget("", tile(12922, false, 0)));
		Store store = new Store();
		store.clogItems.put(12922, 3);
		log(game, store).readPage();
		assertEquals(Integer.valueOf(3), store.clogItems.get(12922));
	}

	@Test
	public void anUnknownTabIsNamedUnknown()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("Zulrah"));
		game.widgets.put(InterfaceID.Collection.ITEMS, widget("", tile(1, true, 1)));
		game.varbits.put(VarbitID.COLLECTION_LAST_TAB, 9);
		Store store = new Store();
		log(game, store).readPage();
		assertEquals("Unknown", store.clogPages.get("Zulrah").tab);
	}

	@Test
	public void aPageWithoutATitleIsNotRead()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.ITEMS, widget("", tile(1, true, 1)));
		Store store = new Store();
		assertFalse(log(game, store).readPage());
		assertTrue(store.clogItems.isEmpty());
		assertEquals(0, store.saves);
	}

	@Test
	public void theTitleCanBeTheHeaderContainersFirstLine()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget(""));
		game.widgets.put(InterfaceID.Collection.HEADER, widget("", widget("Vorkath")));
		game.widgets.put(InterfaceID.Collection.ITEMS_CONTENTS, widget("", tile(21992, true, 1)));
		Store store = new Store();
		assertTrue(log(game, store).readPage());
		assertTrue(store.clogPages.containsKey("Vorkath"));
	}

	@Test
	public void killCountsInThePageHeaderAreSavedEvenWithoutItemTiles()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("Zulrah"));
		game.widgets.put(InterfaceID.Collection.HEADER, widget("", widget("Zulrah"), widget("Obtained: 1/4"), widget("Zulrah kills: 87")));
		Store store = new Store();
		assertTrue(log(game, store).readPage());
		assertEquals(Integer.valueOf(87), store.killCounts.get("Zulrah"));
		assertEquals(1, store.saves);
		assertTrue("no tiles, so no page", store.clogPages.isEmpty());
	}

	@Test
	public void aPageWhoseCountsWereNotDrawnYetIsReadAgainNextTick()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("Zulrah"));
		game.widgets.put(InterfaceID.Collection.ITEMS, widget("", tile(12922, true, 1)));
		Store store = new Store();
		Log l = log(game, store);
		l.readPage();
		assertTrue(store.killCounts.isEmpty());
		assertFalse("nothing there yet", l.retryKillCounts());

		// A page that had counts missing: ask again after the game draws them.
		Log again = log(game, store);
		again.readPage(); // sets the page to look at again
		game.widgets.put(InterfaceID.Collection.HEADER, widget("", widget("Zulrah"), widget("Zulrah kills: 87")));
		assertTrue(again.retryKillCounts());
		assertEquals(Integer.valueOf(87), store.killCounts.get("Zulrah"));
		assertFalse("only once", again.retryKillCounts());
	}

	@Test
	public void theSecondLookIsDroppedWhenAnotherPageIsOnScreenByThen()
	{
		Game game = new Game();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("Zulrah"));
		Store store = new Store();
		Log l = log(game, store);
		l.readPage();
		game.widgets.put(InterfaceID.Collection.HEADER_TEXT, widget("Vorkath"));
		game.widgets.put(InterfaceID.Collection.HEADER, widget("", widget("Vorkath kills: 5")));
		assertFalse(l.retryKillCounts());
		assertNull(store.killCounts.get("Vorkath"));
	}

	// ---- The profile's section ------------------------------------------------------------------

	private static Game gameWithLayout()
	{
		Game game = new Game();
		game.enums.put(TABS_ENUM, new int[]{1});
		game.structs.put(1, Map.of(PARAM_TAB_PAGES, 10));
		game.enums.put(10, new int[]{20, 21});
		game.structs.put(20, Map.of(PARAM_PAGE_NAME, "Zulrah", PARAM_PAGE_ITEMS, 30));
		game.structs.put(21, Map.of(PARAM_PAGE_NAME, "Vorkath", PARAM_PAGE_ITEMS, 31));
		game.enums.put(30, new int[]{12922, 12921});
		game.enums.put(31, new int[]{22000});
		game.varps.put(VarPlayerID.COLLECTION_COUNT, 5);
		game.varps.put(VarPlayerID.COLLECTION_COUNT_MAX, 1700);
		game.varps.put(VarPlayerID.COLLECTION_COUNT_BOSSES, 3);
		game.varps.put(VarPlayerID.COLLECTION_COUNT_BOSSES_MAX, 800);
		return game;
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> map(Object o)
	{
		return (Map<String, Object>) o;
	}

	@Test
	public void theSectionHasTheGamesCountsAndEveryPageOfTheLayout()
	{
		Game game = gameWithLayout();
		Store store = new Store();
		store.clogItems.put(12922, 1);
		store.clogItems.put(12921, 0);
		Log l = log(game, store);
		l.names.put(12922, "Pet snakeling");
		l.names.put(12921, "Tanzanite fang");

		Map<String, Object> out = l.snapshot();
		assertEquals(5, out.get("obtained"));
		assertEquals(1700, out.get("total"));
		assertEquals(3, map(map(out.get("categories")).get("Bosses")).get("obtained"));
		assertEquals(800, map(map(out.get("categories")).get("Bosses")).get("total"));
		assertEquals(Arrays.asList("Bosses", "Raids", "Clues", "Minigames", "Other"), new ArrayList<>(map(out.get("categories")).keySet()));

		Map<String, Object> pages = map(out.get("pages"));
		assertEquals(Arrays.asList("Zulrah", "Vorkath"), new ArrayList<>(pages.keySet()));
		Map<String, Object> zulrah = map(pages.get("Zulrah"));
		assertEquals("Bosses", zulrah.get("tab"));
		List<?> items = (List<?>) zulrah.get("items");
		assertEquals("{id=12922, name=Pet snakeling, quantity=1}", items.get(0).toString());
		assertEquals("{id=12921, name=Tanzanite fang, quantity=0}", items.get(1).toString());
		assertEquals("only what is obtained", "{12922=1}", out.get("items").toString());
	}

	@Test
	public void anItemWithoutAKnownNameIsListedByItsId()
	{
		Store store = new Store();
		Log l = log(gameWithLayout(), store);
		Map<String, Object> out = l.snapshot();
		List<?> items = (List<?>) map(map(out.get("pages")).get("Zulrah")).get("items");
		assertEquals("{id=12922, name=12922, quantity=0}", items.get(0).toString());
	}

	@Test
	public void anOwnedVariantIsMatchedToThePageSlotByName()
	{
		// The log search reported the item as 30805 while the page lists 22000: same name.
		Store store = new Store();
		store.clogItems.put(30805, 1);
		Log l = log(gameWithLayout(), store);
		l.names.put(30805, "Dossier");
		l.names.put(22000, "Dossier");

		Map<String, Object> out = l.snapshot();
		List<?> items = (List<?>) map(map(out.get("pages")).get("Vorkath")).get("items");
		assertEquals("{id=22000, name=Dossier, quantity=1}", items.get(0).toString());
		assertEquals("{30805=1}", out.get("items").toString());
	}

	@Test
	public void pagesSeenOnScreenFillInWhatTheLayoutLacks()
	{
		Store store = new Store();
		ProgressStore.Page seen = new ProgressStore.Page();
		seen.tab = "Other";
		seen.items.add(5);
		store.clogPages.put("Only seen", seen);
		Map<String, Object> out = log(gameWithLayout(), store).snapshot();
		assertEquals(Arrays.asList("Zulrah", "Vorkath", "Only seen"), new ArrayList<>(map(out.get("pages")).keySet()));
	}

	@Test
	public void aCacheThatCannotBeReadFallsBackToThePagesSeen()
	{
		Game game = gameWithLayout();
		game.cacheBroken = true;
		Store store = new Store();
		ProgressStore.Page seen = new ProgressStore.Page();
		seen.tab = "Bosses";
		seen.items.add(12922);
		store.clogPages.put("Zulrah", seen);
		Map<String, Object> out = log(game, store).snapshot();
		assertEquals(List.of("Zulrah"), new ArrayList<>(map(out.get("pages")).keySet()));
	}

	@Test
	public void itemNamesAreLookedUpOncePerItemUntilReset()
	{
		Store store = new Store();
		store.clogItems.put(30805, 1); // not on any page, so its name is needed
		Log l = log(gameWithLayout(), store);
		l.names.put(30805, "Dossier");
		l.names.put(12922, "Pet snakeling");
		l.names.put(12921, "Tanzanite fang");
		l.names.put(22000, "Dragonbone necklace");
		l.snapshot();
		int first = l.lookups.size();
		l.snapshot();
		assertEquals("the second profile asks the game for nothing new", first, l.lookups.size());

		l.reset();
		l.snapshot();
		assertEquals("after a reset the names are read again", first * 2, l.lookups.size());
	}
}
