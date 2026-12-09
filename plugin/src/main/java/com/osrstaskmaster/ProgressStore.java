package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.inject.Inject;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.client.config.ConfigManager;

/**
 * Data that is only visible at certain moments (collection log open, kill-count chat messages)
 * is remembered here, per RuneScape account, in RuneLite's own profile config.
 */
@Slf4j
@Singleton
public class ProgressStore
{
	private static final String KEY = "progress";

	@Inject
	private ConfigManager configManager;

	@Inject
	private Gson gson;

	/** Collection log item id -> quantity obtained (0 entries are items seen but not obtained). */
	public Map<Integer, Integer> clogItems = new LinkedHashMap<>();
	/** Collection log page name -> {tab, items:[ids]} */
	public Map<String, Page> clogPages = new LinkedHashMap<>();
	public Map<String, Integer> killCounts = new LinkedHashMap<>();
	/** The stored Slayer task as last seen in the Slayer rewards interface; null if unknown. */
	public StoredTask storedSlayer;
	/** Slayer tasks finished while the plugin was running (it can't see earlier ones). */
	public int slayerTasksDone;
	/** The latest finished Slayer tasks, newest last, at most {@link #RECENT_SLAYER} of them. */
	public List<FinishedTask> slayerFinished = new ArrayList<>();
	static final int RECENT_SLAYER = 20;
	/** Your pace per boss, under the kill-count chat name (see KillPace): totals only. */
	public Map<String, KillPace.Entry> bossPace = new LinkedHashMap<>();
	/** Your pace per Slayer task, under the task's name. */
	public Map<String, KillPace.Entry> slayerPace = new LinkedHashMap<>();
	/**
	 * Counts of the allowlisted supply items (SupplyItems) as of the last bank visit, kept only while
	 * "Include certain bank data within uploads" and Automatic upload are both on (SupplyTracker).
	 */
	public Map<String, Integer> supplyCounts = new LinkedHashMap<>();
	/** When the bank was last read for {@link #supplyCounts}, epoch millis; 0 when nothing is kept. */
	public long supplyAt;

	public static class FinishedTask
	{
		/** When it was finished, epoch millis. */
		public long at;
		/** The creature or boss; null when the task wasn't seen. */
		public String name;
		public int size;
	}

	/** One more finished Slayer task: counted, and kept with the latest few. */
	public void slayerTaskDone(String name, int size, long at)
	{
		FinishedTask t = new FinishedTask();
		t.at = at;
		t.name = name;
		t.size = size;
		slayerTasksDone++;
		slayerFinished.add(t);
		while (slayerFinished.size() > RECENT_SLAYER)
		{
			slayerFinished.remove(0);
		}
	}

	public static class StoredTask
	{
		public String name;
		public int amount;
		/** SLAYER_STORED_VARP when it was read: if the varp changes, the stored task changed too. */
		public int varp;
	}

	public static class Page
	{
		public String tab;
		public List<Integer> items = new ArrayList<>();
	}

	/** Where saved progress this version couldn't read is set aside, so it's never lost. */
	static final String KEY_UNREADABLE = "progressUnreadable";

	// Only these fields are saved; anything else in old saves (such as wealth) is dropped.
	static class Saved
	{
		Map<Integer, Integer> clogItems;
		Map<String, Page> clogPages;
		Map<String, Integer> killCounts;
		StoredTask storedSlayer;
		int slayerTasksDone;
		List<FinishedTask> slayerFinished;
		Map<String, KillPace.Entry> bossPace;
		Map<String, KillPace.Entry> slayerPace;
		Map<String, Integer> supplyCounts;
		long supplyAt;
	}

	/** Saved progress read back, or null when it can't be read (damaged, or a format this version doesn't know). */
	static Saved read(Gson gson, String json)
	{
		try
		{
			Type t = new TypeToken<Saved>(){}.getType();
			return gson.fromJson(json, t);
		}
		catch (RuntimeException e)
		{
			return null;
		}
	}

	public void load()
	{
		clogItems = new LinkedHashMap<>();
		clogPages = new LinkedHashMap<>();
		killCounts = new LinkedHashMap<>();
		storedSlayer = null;
		slayerTasksDone = 0;
		slayerFinished = new ArrayList<>();
		bossPace = new LinkedHashMap<>();
		slayerPace = new LinkedHashMap<>();
		supplyCounts = new LinkedHashMap<>();
		supplyAt = 0;

		String json = configManager.getRSProfileConfiguration(TaskMasterConfig.GROUP, KEY);
		if (json == null || json.isEmpty())
		{
			return;
		}
		Saved s = read(gson, json);
		if (s == null)
		{
			// Starting fresh would overwrite it on the next save (a collection log page, a kill
			// count). Keep the unreadable copy apart, so a fix or a newer version can still read it.
			log.warn("OSRS TaskMaster: saved progress couldn't be read; kept a copy under '{}' and started fresh", KEY_UNREADABLE);
			configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UNREADABLE, json);
			return;
		}
		if (s.clogItems != null) clogItems = s.clogItems;
		if (s.clogPages != null) clogPages = s.clogPages;
		if (s.killCounts != null) killCounts = s.killCounts;
		storedSlayer = s.storedSlayer;
		slayerTasksDone = Math.max(0, s.slayerTasksDone);
		if (s.slayerFinished != null) slayerFinished = s.slayerFinished;
		if (s.bossPace != null) bossPace = s.bossPace;
		if (s.slayerPace != null) slayerPace = s.slayerPace;
		if (s.supplyCounts != null && s.supplyAt > 0) { supplyCounts = s.supplyCounts; supplyAt = s.supplyAt; }
		// Re-save so any fields from older versions (e.g. wealth) are dropped.
		save();
	}

	public void save()
	{
		Saved s = new Saved();
		s.clogItems = clogItems;
		s.clogPages = clogPages;
		s.killCounts = killCounts;
		s.storedSlayer = storedSlayer;
		s.slayerTasksDone = slayerTasksDone;
		s.slayerFinished = slayerFinished;
		s.bossPace = bossPace;
		s.slayerPace = slayerPace;
		s.supplyCounts = supplyCounts;
		s.supplyAt = supplyAt;
		configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, KEY, gson.toJson(s));
	}
}
