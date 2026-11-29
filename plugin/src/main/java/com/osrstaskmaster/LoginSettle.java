package com.osrstaskmaster;

import net.runelite.api.GameState;

/**
 * Says when the game has finished sending the player's progress after a login, a world hop or a
 * reconnect. The client clears its varbits at those moments and the server sends them again over
 * the next few ticks, so until then quests, diaries and combat achievements read as not done. The
 * plugin takes no profile (no file, upload or completion check) and counts no Slayer task until
 * this says the login has settled.
 *
 * <p>A loading screen inside the game (a region change: LOADING, then LOGGED_IN) changes nothing:
 * the varbits stay. Not thread-safe: use it from the client thread.
 */
final class LoginSettle
{
	/** Ticks after LOGGED_IN before the login's varbits count as in (about 5 seconds). */
	static final int SETTLE_TICKS = 8;

	/** Ticks left to wait; -1 while not waiting (logged out, or already settled). */
	private int ticksLeft = -1;
	private boolean settled;

	/** The game state changed. Returns true when this starts a new wait (a login, hop or reconnect). */
	boolean gameState(GameState state)
	{
		switch (state)
		{
			case LOGGED_IN:
				if (settled || ticksLeft >= 0)
				{
					return false; // back from a loading screen, or already waiting
				}
				ticksLeft = SETTLE_TICKS;
				return true;
			case LOGIN_SCREEN:
			case LOGGING_IN:
			case HOPPING:
			case CONNECTION_LOST:
				// The varbits are cleared and sent again.
				settled = false;
				ticksLeft = -1;
				return false;
			default:
				return false; // LOADING (a region change) and the rest keep things as they are
		}
	}

	/** One game tick. Returns true on the tick the login settles. */
	boolean tick()
	{
		if (ticksLeft > 0 && --ticksLeft == 0)
		{
			ticksLeft = -1;
			settled = true;
			return true;
		}
		return false;
	}

	/** True once the login's varbits are in, until the next logout, hop or reconnect. */
	boolean settled()
	{
		return settled;
	}

	/** The plugin stopped: forget everything. */
	void reset()
	{
		settled = false;
		ticksLeft = -1;
	}
}
