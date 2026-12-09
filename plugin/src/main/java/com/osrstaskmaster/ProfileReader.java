package com.osrstaskmaster;

import java.util.LinkedHashMap;
import java.util.Map;
import javax.inject.Inject;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.Client;
import net.runelite.api.GameState;

/**
 * Takes the player's profile from the game: the one place that knows when it is safe to read
 * (logged in, and the login's varbits all in: see {@link LoginSettle}). Client thread only.
 */
@Slf4j
@Singleton
class ProfileReader
{
	/** Whether the login's varbits are in: no profile is taken before that. */
	final LoginSettle settle = new LoginSettle();

	@Inject private Client client;
	@Inject private SnapshotCollector collector;
	@Inject private CollectionLog collectionLog;
	@Inject private ProgressStore store;
	@Inject private SupplyTracker supplies;

	/**
	 * The profile, or null when it can't be read: not logged in, or the login's varbits aren't all
	 * in yet (see LoginSettle). Must run on the client thread.
	 */
	Map<String, Object> snapshot()
	{
		if (client.getGameState() != GameState.LOGGED_IN || client.getLocalPlayer() == null || !settle.settled())
		{
			return null;
		}
		long started = System.nanoTime();
		Map<String, Object> snapshot = collector.collect();
		snapshot.put("collectionLog", collectionLog.snapshot());
		// A copy, because the profile becomes JSON off the client thread while chat messages keep
		// changing the store's map. Everything else in the profile is built fresh for it.
		snapshot.put("killCounts", new LinkedHashMap<>(store.killCounts));
		// Only with "Include certain bank data within uploads" and Automatic upload both on, and after a bank visit.
		Map<String, Object> supplySection = supplies.section();
		if (supplySection != null)
		{
			snapshot.put("supplies", supplySection);
		}
		if (log.isDebugEnabled())
		{
			log.debug("OSRS TaskMaster: profile read in {} ms", (System.nanoTime() - started) / 1_000_000);
		}
		return snapshot;
	}

	/** What the panel says when a profile can't be taken yet. */
	String notReadyText()
	{
		return client.getGameState() == GameState.LOGGED_IN
			? "Still loading your progress. Try again in a few seconds."
			: "Log in first.";
	}
}
