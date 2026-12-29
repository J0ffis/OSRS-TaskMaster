package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import net.runelite.api.GameState;
import org.junit.Test;

public class LoginSettleTest
{
	/** Ticks until the login settles, or -1 if it doesn't within twice the wait. */
	private static int ticksToSettle(LoginSettle s)
	{
		for (int i = 1; i <= 2 * LoginSettle.SETTLE_TICKS; i++)
		{
			if (s.tick())
			{
				return i;
			}
		}
		return -1;
	}

	@Test
	public void aLoginWaitsForTheVarbits()
	{
		LoginSettle s = new LoginSettle();
		assertFalse("logged out", s.settled());
		assertTrue(s.gameState(GameState.LOGGED_IN));
		assertFalse("just logged in", s.settled());
		assertEquals(LoginSettle.SETTLE_TICKS, ticksToSettle(s));
		assertTrue(s.settled());
		assertFalse("settles once", s.tick());
	}

	@Test
	public void aLoadingScreenInsideTheGameChangesNothing()
	{
		LoginSettle s = new LoginSettle();
		s.gameState(GameState.LOGGED_IN);
		ticksToSettle(s);
		// A region change: LOADING, then LOGGED_IN again. The varbits stay.
		assertFalse(s.gameState(GameState.LOADING));
		assertTrue(s.settled());
		assertFalse("no new wait", s.gameState(GameState.LOGGED_IN));
		assertTrue(s.settled());
	}

	@Test
	public void aLoadingScreenDuringTheWaitDoesntRestartIt()
	{
		LoginSettle s = new LoginSettle();
		s.gameState(GameState.LOGGED_IN);
		s.tick();
		s.tick();
		s.gameState(GameState.LOADING);
		assertFalse(s.gameState(GameState.LOGGED_IN));
		assertEquals(LoginSettle.SETTLE_TICKS - 2, ticksToSettle(s));
	}

	@Test
	public void hoppingLoggingOutOrLosingTheConnectionWaitsAgain()
	{
		for (GameState leave : new GameState[]{GameState.HOPPING, GameState.LOGIN_SCREEN, GameState.CONNECTION_LOST})
		{
			LoginSettle s = new LoginSettle();
			s.gameState(GameState.LOGGED_IN);
			ticksToSettle(s);
			s.gameState(leave);
			assertFalse(leave + ": not settled", s.settled());
			assertEquals(leave + ": no ticks count while away", -1, ticksToSettle(s));
			assertTrue(leave + ": back in", s.gameState(GameState.LOGGED_IN));
			assertEquals(leave.toString(), LoginSettle.SETTLE_TICKS, ticksToSettle(s));
		}
	}

	@Test
	public void resetForgetsEverything()
	{
		LoginSettle s = new LoginSettle();
		s.gameState(GameState.LOGGED_IN);
		ticksToSettle(s);
		s.reset();
		assertFalse(s.settled());
		// The plugin started again while logged in: it waits like a login.
		assertTrue(s.gameState(GameState.LOGGED_IN));
		assertEquals(LoginSettle.SETTLE_TICKS, ticksToSettle(s));
	}

	@Test
	public void retryAfterIsReadSafely()
	{
		assertEquals(12, UploadWire.retryAfterSeconds("12"));
		assertEquals(12, UploadWire.retryAfterSeconds(" 12 "));
		assertEquals("at least a second", 1, UploadWire.retryAfterSeconds("0"));
		assertEquals("at most two minutes", 120, UploadWire.retryAfterSeconds("86400"));
		assertEquals("missing", 30, UploadWire.retryAfterSeconds(null));
		assertEquals("too many new players: as long as the server says", 2400, UploadWire.newProfileWaitSeconds("2400"));
		assertEquals("but at most an hour", 3600, UploadWire.newProfileWaitSeconds("86400"));
		assertEquals(600, UploadWire.newProfileWaitSeconds(null));
		assertEquals("an HTTP date instead of seconds", 30, UploadWire.retryAfterSeconds("Wed, 21 Oct 2026 07:28:00 GMT"));
	}
}
