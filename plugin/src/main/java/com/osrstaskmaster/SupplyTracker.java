package com.osrstaskmaster;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.inject.Inject;
import javax.inject.Singleton;
import net.runelite.api.Client;
import net.runelite.api.EnumComposition;
import net.runelite.api.Item;
import net.runelite.api.ItemContainer;
import net.runelite.api.gameval.InventoryID;
import net.runelite.client.game.ItemManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Supply goals: the counts of the allowlisted supply items ({@link SupplyItems}) as of the last
 * time the player opened their bank. Off unless the player switched on "Include certain bank data
 * within uploads" AND Automatic upload (see {@link #active}); then it only looks at the bank
 * when it is opened, only keeps those named items (no other item, total or value), and only
 * for uploading. Switching either off clears what was kept. Client thread.
 */
@Singleton
class SupplyTracker
{
	@Inject private TaskMasterConfig config;
	@Inject private UploadSettings settings;
	@Inject ProgressStore store; // package-private: SupplyTrackerTest
	@Inject private ItemManager itemManager;
	@Inject private Client client;

	private static final Logger log = LoggerFactory.getLogger(SupplyTracker.class);

	// The bank's potion storage is not an item container: the game keeps the doses in varbits and
	// RuneLite's own bank-tags plugin reads them by running two client scripts over these enums
	// (a list of potion enums; each one has the item per withdraw size). Same here, same numbers.
	private static final int[] POTION_STORE_ENUMS = {4826, 4829};
	private static final int SCRIPT_POTION_DOSES = 3750;
	private static final int SCRIPT_POTION_WITHDRAW_DOSES = 4818;

	/** Bank counts are read only while the player has opted in to them and to Automatic upload. */
	boolean active()
	{
		return config.includeBankData() && settings.autoUpload();
	}

	/**
	 * The bank container changed (opened, or items moved in it). True when the counts changed, so
	 * the profile should go out again. Does nothing unless {@link #active}.
	 */
	boolean onContainer(int containerId, ItemContainer container)
	{
		if (containerId != InventoryID.BANK || container == null || !active())
		{
			return false;
		}
		List<SupplyReader.Stack> slots = new ArrayList<>();
		for (Item item : container.getItems())
		{
			// Only the name is looked at, and only to match it against the allowlist.
			slots.add(new SupplyReader.Stack(item.getQuantity() > 0 ? itemManager.getItemComposition(item.getId()).getName() : null, item.getQuantity()));
		}
		List<SupplyReader.Stack> potionStore = potionStore();
		Map<String, Integer> counts = SupplyReader.read(slots, potionStore);
		// Sizes only, never names or counts of items.
		log.debug("OSRS TaskMaster: read the bank: {} supply items counted, {} potions in potion storage", counts.size(), potionStore.size());
		return record(counts, System.currentTimeMillis());
	}

	/**
	 * The doses in the bank's potion storage, one entry per potion stored: an item of that potion
	 * (the withdraw size the player picked) and the doses stored in total. Empty if the storage
	 * can't be read, so the bank's own items still count. Client thread.
	 */
	private List<SupplyReader.Stack> potionStore()
	{
		List<SupplyReader.Stack> out = new ArrayList<>();
		try
		{
			for (int listId : POTION_STORE_ENUMS)
			{
				EnumComposition list = client.getEnum(listId);
				if (list == null)
				{
					continue;
				}
				for (int potionEnumId : list.getIntVals())
				{
					EnumComposition potion = client.getEnum(potionEnumId);
					client.runScript(SCRIPT_POTION_DOSES, potionEnumId);
					int doses = client.getIntStack()[0];
					client.runScript(SCRIPT_POTION_WITHDRAW_DOSES, potionEnumId);
					int withdraw = client.getIntStack()[0];
					if (potion != null && doses > 0 && withdraw > 0)
					{
						// Only the name is looked at, and only to match it against the allowlist.
						out.add(new SupplyReader.Stack(itemManager.getItemComposition(potion.getIntValue(withdraw)).getName(), doses));
					}
				}
			}
		}
		catch (RuntimeException e)
		{
			log.debug("Could not read the potion storage", e);
			out.clear();
		}
		return out;
	}

	/** Keeps {@code counts} as of {@code now}; true when they differ from what was kept. */
	boolean record(Map<String, Integer> counts, long now)
	{
		boolean changed = !counts.equals(store.supplyCounts) || store.supplyAt == 0;
		store.supplyCounts = new LinkedHashMap<>(counts);
		store.supplyAt = now;
		store.save();
		return changed;
	}

	/** The profile's "supplies" section, or null when nothing is kept or the options are off. */
	Map<String, Object> section()
	{
		if (!active() || store.supplyAt == 0)
		{
			return null;
		}
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("asOf", store.supplyAt);
		out.put("counts", new LinkedHashMap<>(store.supplyCounts));
		return out;
	}

	/** Forgets the kept counts (an option was switched off). True when there was anything. */
	boolean clear()
	{
		boolean had = store.supplyAt != 0 || !store.supplyCounts.isEmpty();
		store.supplyCounts = new LinkedHashMap<>();
		store.supplyAt = 0;
		if (had)
		{
			store.save();
		}
		return had;
	}
}
