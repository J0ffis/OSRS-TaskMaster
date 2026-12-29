package com.osrstaskmaster;

import static com.osrstaskmaster.UploadFakes.KEY;
import static com.osrstaskmaster.UploadFakes.await;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import com.osrstaskmaster.UploadFakes.Reply;
import com.osrstaskmaster.UploadFakes.Rig;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import net.runelite.api.GameState;
import okhttp3.Request;
import org.junit.Test;

/**
 * The upload state machine: when a profile goes out, what the panel says about each kind of
 * reply, and what is held back or sent again. Runs the real UploadService with a recording panel
 * and a pretend upload server (see UploadFakes).
 */
public class UploadServiceTest
{
	private static final Reply OK = new Reply(200, "{\"ok\":true,\"public\":false}", null);
	private static final Reply NO_PICKS = new Reply(404, "{}", null);

	/** An upload server that accepts profiles and has no suggestions saved yet. */
	private static Rig rig()
	{
		Rig r = new Rig();
		r.server.answer = req -> req.method().equals("PUT") ? OK : NO_PICKS;
		return r;
	}

	private static int puts(Rig r)
	{
		int n = 0;
		synchronized (r.server.requests)
		{
			for (Request q : r.server.requests)
			{
				if (q.method().equals("PUT"))
				{
					n++;
				}
			}
		}
		return n;
	}

	@Test
	public void withUploadsOffTheProfileIsSavedAndNothingIsSent()
	{
		Rig r = rig();
		r.settings.auto = false;
		r.upload.sync(false);
		assertTrue(r.view.last().startsWith("Profile up to date"));
		assertEquals("saved to the profile file", 1, r.files.written.size());
		assertTrue(r.files.written.get(0).startsWith("Tester:"));
		assertEquals(0, r.server.count());
		assertFalse(r.upload.busy());
		assertEquals("judged for alerts only on the client thread", 0, r.alerts.applied.size());
		r.clientThread.runAll();
		assertEquals(1, r.alerts.applied.size());
	}

	@Test
	public void anUploadCarriesTheKeyAndTheProfileAndThenFetchesTheSuggestions()
	{
		Rig r = rig();
		r.upload.sync(true);
		assertTrue("the panel says it is uploading", r.view.said("Uploading..."));
		await(() -> r.view.said("Uploaded at"));
		assertFalse(r.upload.busy());
		assertTrue("private by default", r.view.last().endsWith("(private: only your link can see it)."));
		Request put = r.server.request(0);
		assertEquals("http://upload.test/v1/profile", put.url().toString());
		assertEquals("Bearer " + KEY, put.header("Authorization"));
		String body = r.server.bodies.get(0);
		assertTrue(body, body.contains("\"name\":\"Tester\""));
		assertTrue(body, body.contains("\"public\":false"));
		assertFalse("no account tag for a private profile", body.contains("\"account\""));

		r.clientThread.runAll();
		await(() -> r.server.count() == 2);
		assertEquals("GET", r.server.request(1).method());
		assertEquals("http://upload.test/v1/picks/" + UploadKeys.deriveId(KEY), r.server.request(1).url().toString());
		assertEquals("asked as the owner, or supply goals would be missing", UploadKeys.deriveEditToken(KEY), r.server.request(1).header("X-Edit-Token"));
		await(() -> !r.view.picksAt.isEmpty());
		assertEquals("nothing saved yet by the website", Long.valueOf(0), r.view.picksAt.get(0));
	}

	@Test
	public void aPublicProfileSendsTheOneWayAccountTag()
	{
		Rig r = new Rig(true);
		r.server.answer = req -> req.method().equals("PUT") ? new Reply(200, "{\"ok\":true,\"public\":true}", null) : NO_PICKS;
		r.upload.sync(false);
		await(() -> r.view.said("Uploaded at"));
		String body = r.server.bodies.get(0);
		assertTrue(body, body.contains("\"public\":true"));
		assertTrue(body, body.contains("\"account\":\"" + UploadKeys.accountTag(UploadFakes.ACCOUNT) + "\""));
		assertFalse("never the hash itself", body.contains(String.valueOf(UploadFakes.ACCOUNT)));
		assertTrue(r.view.last().endsWith("(public)."));
	}

	private static final Reply SCORED = new Reply(200,
		"{\"ok\":true,\"public\":false,\"hiscore\":{\"listed\":true,\"pts\":1250,\"tasks\":34,\"rank\":12,\"note\":null}}", null);
	private static final String SCORE = "true/1,250 pts · 34 tasks · rank 12";

	private static Rig scoring()
	{
		Rig r = new Rig();
		r.server.answer = req -> req.method().equals("PUT") ? SCORED : NO_PICKS;
		return r;
	}

	/** The body of the nth profile upload (from 0). */
	private static String put(Rig r, int n)
	{
		synchronized (r.server.requests)
		{
			for (int i = 0; i < r.server.requests.size(); i++)
			{
				if (r.server.requests.get(i).method().equals("PUT") && n-- == 0)
				{
					return r.server.bodies.get(i);
				}
			}
		}
		throw new AssertionError("no such upload");
	}

	private static String lastHiscore(Rig r)
	{
		return r.view.hiscores.get(r.view.hiscores.size() - 1);
	}

	@Test
	public void theHiscoresAreOffByDefault()
	{
		TaskMasterConfig defaults = new TaskMasterConfig()
		{
		};
		assertFalse(defaults.hiscore());
		assertFalse(defaults.autoUpload());

		Rig r = scoring();
		r.upload.sync(false);
		await(() -> r.view.said("Uploaded at"));
		assertFalse(put(r, 0).contains("hiscore"));
		assertFalse(put(r, 0).contains("\"account\""));
		assertTrue("no score shown", r.view.hiscores.isEmpty());
	}

	@Test
	public void switchingTheHiscoresOnOrOffUploadsStraightAway()
	{
		Rig r = scoring();
		r.minMinutes[0] = 5;
		r.setHiscore(true);
		assertEquals("no score yet", "true/null", lastHiscore(r));
		r.clientThread.runAll();
		await(() -> r.view.hiscores.contains(SCORE));
		assertTrue(put(r, 0), put(r, 0).contains("\"hiscore\":true"));
		assertTrue(put(r, 0).contains("\"public\":false"));
		assertTrue(put(r, 0).contains(UploadKeys.accountTag(UploadFakes.ACCOUNT)));

		await(() -> !r.upload.busy());
		r.setHiscore(false);
		assertEquals("the line goes at once", "false/null", lastHiscore(r));
		r.clientThread.runAll();
		await(() -> puts(r) == 2);
		await(() -> !r.upload.busy());
		assertFalse(put(r, 1), put(r, 1).contains("hiscore"));
		assertFalse("nor the account tag", put(r, 1).contains("\"account\""));
		assertEquals("a reply doesn't bring it back", "false/null", lastHiscore(r));
	}

	@Test
	public void aHiscoresChangeAtTheLoginScreenGoesOutOnceTheLoginSettles()
	{
		for (boolean join : new boolean[]{true, false})
		{
			Rig r = scoring();
			r.minMinutes[0] = 60;     // neither the wait between updates
			r.autoSync[0] = false;    // nor automatic updates being off holds it back
			r.hiscore[0] = !join;
			r.upload.sync(true);
			await(() -> puts(r) == 1);
			await(() -> !r.upload.busy());
			r.clientThread.runAll();

			// Logged out: there is no profile to take, and no account to ask about.
			java.util.Map<String, Object> snap = r.reader.snap;
			r.reader.settle.gameState(GameState.LOGIN_SCREEN);
			r.reader.snap = null;
			r.keys.profileKey = null;
			r.setHiscore(join);
			r.clientThread.runAll();
			assertEquals("nothing can go yet", 1, puts(r));
			assertFalse("and it isn't refused", r.view.said("log in first"));

			// The same account logs in again.
			r.keys.profileKey = UploadFakes.PROFILE_KEY;
			r.reader.snap = snap;
			r.reader.settle();
			r.upload.onSettled();
			r.upload.tick();
			await(() -> puts(r) == 2);
			assertEquals(join, put(r, 1).contains("\"hiscore\":true"));
			await(() -> !r.upload.busy());
			r.upload.tick();
			assertEquals("only once", 2, puts(r));
		}
	}

	@Test
	public void aHiscoresChangeDuringAnotherUploadGoesRightAfterIt()
	{
		Rig r = scoring();
		r.minMinutes[0] = 60;
		r.server.gate = new CountDownLatch(1);
		r.hiscore[0] = true;
		r.upload.sync(true);
		await(() -> r.server.count() == 1);
		r.setHiscore(false);
		r.clientThread.runAll();
		r.upload.tick();
		assertEquals(1, puts(r));
		r.server.gate.countDown();
		await(() -> !r.upload.busy());
		r.upload.tick();
		await(() -> puts(r) == 2);
		assertFalse(put(r, 1).contains("hiscore"));
		assertFalse("the first reply's score isn't shown after leaving", r.view.hiscores.contains(SCORE));
	}

	@Test
	public void theScoreIsShownEvenWhenTheSuggestionsAreUnchanged()
	{
		Rig r = rig();
		r.hiscore[0] = true;
		String picks = "\"picksAt\":123";
		r.server.answer = req -> new Reply(200, req.method().equals("PUT")
			? SCORED.body.replace("\"ok\":true", "\"ok\":true," + picks) : "{" + picks + ",\"uploadedAt\":5,\"goals\":[]}", null);
		r.upload.fetchPicks();
		await(() -> !r.view.picksAt.isEmpty());
		r.clientThread.runAll();
		r.upload.sync(false); // an automatic update: the list hasn't changed, so it isn't asked for
		await(() -> r.view.hiscores.contains(SCORE));
		await(() -> !r.upload.busy());
		r.clientThread.runAll();
		assertEquals("the first list and the upload", 2, r.server.count());
	}

	@Test
	public void leavingTheHiscoresWhileTheServiceIsDownGoesOutWhenTheBackoffEnds()
	{
		Rig r = scoring();
		r.minMinutes[0] = 60;     // it doesn't wait for the next update
		r.autoSync[0] = false;    // nor need automatic updates
		r.hiscore[0] = true;
		r.server.answer = req -> req.method().equals("PUT") ? new Reply(503, "oops", null) : NO_PICKS;
		r.setHiscore(false);
		r.clientThread.runAll();
		await(() -> r.view.said("Upload failed: server error 503"));
		await(() -> !r.clientThread.queue.isEmpty());
		r.clientThread.runAll();
		r.upload.tick();
		assertEquals("not while the service is backed off", 1, puts(r));

		r.server.answer = req -> req.method().equals("PUT") ? SCORED : NO_PICKS;
		r.upload.backoff.succeeded(); // the wait is over
		r.upload.tick();
		await(() -> puts(r) == 2);
		assertFalse(put(r, 1), put(r, 1).contains("hiscore"));
		await(() -> !r.upload.busy());
		r.clientThread.runAll();
		r.upload.tick();
		assertEquals("only once", 2, puts(r));
	}

	@Test
	public void oneAccountsScoreIsNeverShownForAnother() throws Exception
	{
		Rig r = scoring();
		r.hiscore[0] = true;
		r.server.gate = new CountDownLatch(1);
		r.upload.sync(true);
		await(() -> r.server.count() == 1);
		r.keys.profileKey = "rsprofile.other";
		r.actions.showUploadMode(); // what the plugin does when RuneLite's account profile changes
		r.server.gate.countDown();
		await(() -> r.view.said("Uploaded at"));
		Thread.sleep(200); // there is nothing to wait on when it is ignored
		assertEquals("true/null", lastHiscore(r));
	}

	@Test
	public void theHiscoresLineNeedsAutomaticUploadToo()
	{
		Rig r = scoring();
		r.settings.auto = false;
		r.setHiscore(true);
		r.clientThread.runAll();
		assertEquals("false/null", lastHiscore(r));
		assertEquals(0, r.server.count());
	}

	@Test
	public void theHiscoreLineCoversEachReply()
	{
		com.google.gson.Gson g = new com.google.gson.Gson();
		assertTrue("a server from before the hiscores", HiscoreText.line(new java.util.HashMap<>()).contains("no hiscores yet"));
		assertTrue(HiscoreText.line(g.fromJson("{\"hiscore\":{\"pts\":0,\"tasks\":0}}", java.util.Map.class)).startsWith("You're in."));
		assertEquals("5 pts · 1 task Name taken.",
			HiscoreText.line(g.fromJson("{\"hiscore\":{\"pts\":5,\"tasks\":1,\"rank\":null,\"note\":\"Name taken.\"}}", java.util.Map.class)));
	}

	@Test
	public void aNoteFromTheServerIsShownInPlaceOfTheUsualMessage()
	{
		Rig r = rig();
		r.server.answer = req -> new Reply(200, "{\"ok\":true,\"public\":false,\"note\":\"Another account is already showing this name publicly.\"}", null);
		r.upload.sync(false);
		await(() -> r.view.said("Another account"));
		assertFalse("a note is a warning, not a success", r.view.statusOk.get(r.view.statusOk.size() - 1));
	}

	@Test
	public void anUploadTooSoonAfterTheLastIsSentAgainWhenTheServerSays()
	{
		Rig r = rig();
		int[] puts = {0};
		r.server.answer = req ->
		{
			if (!req.method().equals("PUT"))
			{
				return NO_PICKS;
			}
			return puts[0]++ == 0 ? new Reply(429, "{\"error\":\"too soon\"}", "7") : OK;
		};
		r.upload.sync(false);
		await(() -> r.view.said("follows in 7 s"));
		assertFalse("not stuck on Uploading", r.upload.busy());
		r.clientThread.runAll();
		assertEquals("one wait is scheduled", 1, r.scheduled.size());
		assertEquals(7, r.scheduled.get(0).delay);
		assertEquals(TimeUnit.SECONDS, r.scheduled.get(0).unit);

		r.scheduled.get(0).task.run();
		r.clientThread.runAll();
		await(() -> puts(r) == 2);
		await(() -> r.view.said("Uploaded at"));
	}

	@Test
	public void aRetryAfterLoggingOutSendsTheUploadAsItWas()
	{
		Rig r = rig();
		int[] puts = {0};
		r.server.answer = req ->
		{
			if (!req.method().equals("PUT"))
			{
				return NO_PICKS;
			}
			return puts[0]++ == 0 ? new Reply(429, "{}", "5") : OK;
		};
		r.upload.sync(false);
		await(() -> r.view.said("follows in 5 s"));
		r.clientThread.runAll();
		// Logged out before the wait ends: there is no new profile to take, so the old one goes.
		r.reader.settle.gameState(GameState.LOGIN_SCREEN);
		r.reader.snap = null;
		r.scheduled.get(0).task.run();
		r.clientThread.runAll();
		await(() -> puts(r) == 2);
		assertEquals(r.server.bodies.get(0), r.server.bodies.get(1));
	}

	@Test
	public void aWaitingRetryIsDroppedWhenUploadsAreSwitchedOff()
	{
		Rig r = rig();
		r.server.answer = req -> req.method().equals("PUT") ? new Reply(429, "{}", "5") : NO_PICKS;
		r.upload.sync(false);
		await(() -> r.view.said("follows in 5 s"));
		r.clientThread.runAll();
		r.settings.auto = false;
		r.scheduled.get(0).task.run();
		r.clientThread.runAll();
		assertEquals(1, puts(r));
	}

	@Test
	public void anUnreachableServerIsNamedAndTheProfileIsSentAgainLater()
	{
		Rig r = rig();
		r.server.answer = req -> null;
		r.upload.sync(false);
		await(() -> r.view.said("Couldn't reach the upload server (http://upload.test)"));
		assertFalse("the failure is shown as a problem", r.view.statusOk.get(r.view.statusOk.size() - 1));
		assertFalse(r.upload.busy());
		assertTrue("the player is told it is queued", r.view.said("the upload is queued"));

		r.server.answer = req -> req.method().equals("PUT") ? OK : NO_PICKS;
		r.clientThread.runAll(); // marks the profile as due again, and the service as failing
		assertEquals("told once, in the chat", 1, r.alerts.notices.size());
		assertTrue(r.alerts.notices.get(0), r.alerts.notices.get(0).contains("queued"));
		r.upload.tick();
		assertEquals("not asked again while the service is backed off", 1, puts(r));

		r.upload.backoff.succeeded(); // the wait is over
		r.upload.tick();
		await(() -> puts(r) == 2);
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		assertEquals("and told when it went through", 2, r.alerts.notices.size());
		assertTrue(r.alerts.notices.get(1), r.alerts.notices.get(1).contains("gone through"));
	}

	@Test
	public void aBusyServiceIsWaitedOutNotAskedEveryFewSeconds()
	{
		// Cloudflare's own limit or a used-up daily allowance: a 429 with no (or a long) Retry-After.
		for (String retryAfter : new String[]{null, "60"})
		{
			Rig r = rig();
			r.server.answer = req -> req.method().equals("PUT") ? new Reply(429, "<html>busy</html>", retryAfter) : NO_PICKS;
			r.upload.sync(false);
			await(() -> r.view.said("The upload service is busy"));
			r.clientThread.runAll();
			assertEquals("no quick retry is scheduled", 0, r.scheduled.size());
			assertEquals(1, r.alerts.notices.size());
			assertTrue(r.upload.backoff.blocked(System.currentTimeMillis()));
			r.upload.tick();
			assertEquals(1, puts(r));
		}
	}

	@Test
	public void tooManyNewPlayersOnOneNetworkIsExplainedAndWaitedOut()
	{
		Rig r = rig();
		Reply busy = new Reply(429, "{\"error\":\"Too many new players\",\"reason\":\"new-profiles\",\"retryAfter\":2400}", "2400");
		int[] sent = {0};
		r.server.answer = req -> !req.method().equals("PUT") ? NO_PICKS : sent[0]++ == 0 ? busy : OK;
		r.upload.sync(false);
		await(() -> r.view.said("Several new players have uploaded from your internet connection"));
		assertTrue(r.view.last(), r.view.last().contains("will upload on its own in about 40 minutes"));
		r.clientThread.runAll();
		assertEquals("no quick retry", 0, r.scheduled.size());
		assertEquals("the service isn't down, so the chat says nothing", 0, r.alerts.notices.size());
		long now = System.currentTimeMillis();
		assertTrue("the whole wait, past the usual two minutes and half hour", r.upload.backoff.blocked(now + 39 * 60_000L));
		assertFalse(r.upload.backoff.blocked(now + 42 * 60_000L));
		r.upload.tick();
		assertEquals(1, puts(r));
		r.upload.backoff.succeeded(); // the wait is over
		r.minMinutes[0] = 0;
		r.upload.tick();
		await(() -> r.view.said("Uploaded at"));
		assertEquals(2, puts(r));
	}

	@Test
	public void theWaitGrowsWithEachFailureAndIsClearedByASuccess()
	{
		UploadBackoff b = new UploadBackoff();
		assertFalse(b.blocked(0));
		long first = b.failed(0, 0.5, 0);
		assertEquals("a minute, with no spread at the middle", UploadBackoff.BASE_MS, first);
		assertTrue(b.blocked(first - 1));
		assertFalse(b.blocked(first));
		assertEquals(2 * UploadBackoff.BASE_MS, b.failed(0, 0.5, 0));
		assertEquals(4 * UploadBackoff.BASE_MS, b.failed(0, 0.5, 0));
		for (int i = 0; i < 20; i++)
		{
			b.failed(0, 1.0, 0);
		}
		assertEquals("never longer than half an hour (plus spread)", (long) (UploadBackoff.MAX_MS * 1.25), b.failed(0, 1.0, 0));
		assertEquals("the server's own request wins when longer", UploadBackoff.MAX_MS, new UploadBackoff().failed(0, 0, 10 * UploadBackoff.MAX_MS));
		assertTrue(b.succeeded());
		assertFalse(b.blocked(0));
		assertFalse("nothing to recover from", b.succeeded());
	}

	@Test
	public void theSyncButtonWorksOnlyEveryThirtySeconds()
	{
		Rig r = rig();
		r.upload.syncPicks();
		await(() -> puts(r) == 1);
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		await(() -> r.server.count() == 2); // the upload, and the suggestions the panel's Sync asks for
		int requests = r.server.count();
		r.upload.syncPicks();
		r.upload.syncPicks();
		assertTrue(r.view.last(), r.view.last().startsWith("Synced a moment ago. Try again in "));
		assertEquals("clicks within the half minute cost the service nothing", requests, r.server.count());
	}

	/** A rig with a 10 minute gap, a clock the test moves, and one upload already sent. */
	private static Rig tiered(long[] clock)
	{
		Rig r = rig();
		r.minMinutes[0] = 10;
		clock[0] = 1_000_000_000L;
		r.upload.clock = () -> clock[0];
		r.upload.sync(false);
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		assertEquals(1, puts(r));
		return r;
	}

	private static final long MINUTE = 60_000L;

	@Test
	public void routineProgressWaitsThreeTimesTheGapAndMilestonesDoNot()
	{
		long[] t = new long[1];
		Rig routine = tiered(t);
		routine.upload.changedRoutine(); // a kill count
		t[0] += 11 * MINUTE;
		routine.upload.tick();
		assertEquals("11 minutes is not enough for kill counts", 1, puts(routine));
		t[0] += 20 * MINUTE; // 31 minutes in all
		routine.upload.tick();
		await(() -> puts(routine) == 2);

		Rig milestone = tiered(t);
		milestone.upload.changed(); // a level-up, a quest, a collection log slot
		t[0] += 11 * MINUTE;
		milestone.upload.tick();
		await(() -> puts(milestone) == 2);

		Rig mixed = tiered(t);
		mixed.upload.changedRoutine();
		mixed.upload.changed(); // a milestone among the kill counts: the whole profile goes at the normal pace
		t[0] += 11 * MINUTE;
		mixed.upload.tick();
		await(() -> puts(mixed) == 2);
	}

	@Test
	public void routineProgressNeverWaitsMoreThanAnHour()
	{
		long[] t = new long[1];
		Rig r = tiered(t);
		r.minMinutes[0] = 60; // three times that would be three hours
		r.upload.changedRoutine();
		t[0] += 59 * MINUTE;
		r.upload.tick();
		assertEquals(1, puts(r));
		t[0] += 2 * MINUTE;
		r.upload.tick();
		await(() -> puts(r) == 2);
	}

	@Test
	public void leavingTheWorldSendsRoutineProgressWithoutWaiting()
	{
		long[] t = new long[1];
		Rig r = tiered(t);
		r.upload.changedRoutine();
		t[0] += 2 * MINUTE;
		r.upload.tick(); // far too soon for an update: a copy is kept instead
		assertEquals(1, puts(r));
		r.upload.flushPending(); // logging out or hopping
		await(() -> puts(r) == 2);
	}

	@Test
	public void anUploadThatFailedIsRetriedAtTheBackoffPaceNotTheRoutineOne()
	{
		long[] t = new long[1];
		Rig r = tiered(t);
		r.server.answer = req -> req.method().equals("PUT") ? new Reply(503, "oops", null) : NO_PICKS;
		r.upload.changedRoutine();
		t[0] += 31 * MINUTE;
		r.upload.tick();
		await(() -> r.view.said("Upload failed: server error 503"));
		r.clientThread.runAll();
		assertEquals(2, puts(r));

		r.server.answer = req -> req.method().equals("PUT") ? OK : NO_PICKS;
		r.upload.backoff.succeeded(); // the wait is over
		t[0] += 11 * MINUTE; // past the normal gap, well short of the routine one
		r.upload.tick();
		await(() -> puts(r) == 3);
	}

	@Test
	public void theSyncButtonDoesNothingOutsideDeveloperMode()
	{
		Rig r = rig();
		r.settings.manualSync = false; // a released plugin
		r.upload.syncPicks();
		assertEquals("nothing is sent", 0, r.server.count());
		assertEquals("nothing is saved", 0, r.files.written.size());
		assertTrue(r.view.statuses.isEmpty());
	}

	@Test
	public void suggestionsAreNotAskedForAgainWhenTheWebsiteSavedNothingNew()
	{
		Rig r = rig();
		r.server.answer = req -> req.method().equals("PUT") ? new Reply(200, "{\"ok\":true,\"public\":false,\"picksAt\":123}", null)
			: new Reply(200, "{\"picksAt\":123,\"uploadedAt\":5,\"goals\":[]}", null);
		r.upload.fetchPicks();
		await(() -> !r.view.picksAt.isEmpty());
		r.clientThread.runAll();
		int before = r.server.count();

		r.upload.sync(false); // the automatic update
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		assertEquals("only the upload went out", before + 1, r.server.count());

		r.server.answer = req -> req.method().equals("PUT") ? new Reply(200, "{\"ok\":true,\"public\":false,\"picksAt\":456}", null) : NO_PICKS;
		r.upload.backoff.succeeded();
		r.upload.sync(false);
		await(() -> r.server.count() == before + 2);
		await(() -> r.clientThread.queue.size() >= 2); // the reply was handled: service OK, and the suggestions to ask for
		r.clientThread.runAll();
		await(() -> r.server.count() == before + 3); // the website saved a new list: it is fetched
		assertEquals("GET", r.server.request(before + 2).method());
	}

	@Test
	public void aServerErrorIsReportedAndRetriedButARefusalIsNot()
	{
		Rig r = rig();
		r.server.answer = req -> req.method().equals("PUT") ? new Reply(503, "oops", null) : NO_PICKS;
		r.upload.sync(false);
		await(() -> r.view.said("Upload failed: server error 503"));
		r.clientThread.runAll();
		r.upload.tick();
		assertEquals("not at once: the service is backed off", 1, puts(r));
		r.upload.backoff.succeeded(); // the wait is over
		r.upload.tick();
		await(() -> puts(r) == 2);
		await(() -> !r.upload.busy());

		Rig refused = rig();
		refused.server.answer = req -> req.method().equals("PUT")
			? new Reply(400, "{\"error\":\"Profiles must not contain wealth data\"}", null) : NO_PICKS;
		refused.upload.sync(false);
		await(() -> refused.view.said("Upload failed: Profiles must not contain wealth data"));
		refused.clientThread.runAll();
		refused.upload.tick();
		assertEquals("a refusal would only be refused again", 1, puts(refused));
	}

	@Test
	public void aSecondUpdateWhileOneIsOnItsWayWaitsForTheNext()
	{
		Rig r = rig();
		r.upload.lock(); // a link reset or delete is under way
		assertTrue(r.upload.busy());
		r.upload.sync(false);
		assertEquals("saved, but not sent", 1, r.files.written.size());
		assertEquals(0, r.server.count());

		r.upload.unlock();
		assertFalse(r.upload.busy());
		r.upload.tick(); // the held update is due
		await(() -> puts(r) == 1);
	}

	@Test
	public void theCopyKeptForLoggingOutIsUploadedIfItsKeyStillBelongsToTheAccount()
	{
		Rig r = rig();
		r.minMinutes[0] = 5;
		r.upload.sync(false);
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		int judged = r.alerts.applied.size();

		r.upload.changed();
		r.upload.tick(); // too soon for an update: a copy is kept instead
		assertEquals(1, puts(r));
		r.upload.flushPending();
		await(() -> puts(r) == 2);
		r.clientThread.runAll();
		assertEquals("the player has left the world: not judged for alerts", judged, r.alerts.applied.size());
	}

	@Test
	public void theCopyKeptForLoggingOutIsNotSentUnderKeysThatWereReset()
	{
		Rig r = rig();
		r.minMinutes[0] = 5;
		r.upload.sync(false);
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		r.upload.changed();
		r.upload.tick();

		r.keys.set(UploadFakes.PROFILE_KEY, "AnotherKey_0123456789-abcdefghijklmnopqrstuvwxyz");
		r.upload.flushPending();
		await(() -> r.view.said("Your links changed, so that upload was skipped"));
		assertFalse("not stuck on Uploading", r.upload.busy());
		assertEquals("nothing went out under the old key", 1, puts(r));
	}

	@Test
	public void nothingKeptMeansNothingToFlush()
	{
		Rig r = rig();
		r.upload.flushPending();
		assertEquals(0, r.server.count());
		assertEquals(0, r.files.written.size());
	}

	@Test
	public void aNewAccountsFirstProfileGoesOutOnceItsLoginHasSettled()
	{
		Rig r = rig();
		r.upload.onSettled();
		assertEquals("an old login (a hop) changes nothing", 0, r.server.count());

		r.upload.newAccount();
		r.upload.onSettled();
		await(() -> puts(r) == 1);
		await(() -> r.server.count() == 2); // and the website's suggestions
		r.upload.onSettled();
		assertEquals("only once", 2, r.server.count());
	}

	@Test
	public void theSyncButtonUploadsOnceSettledAndOtherwiseSaysWhy()
	{
		Rig r = rig();
		r.upload.syncPicks();
		await(() -> puts(r) == 1);
		assertTrue(r.view.said("Uploading..."));

		Rig loading = rig();
		loading.reader.settle.gameState(GameState.HOPPING);
		loading.reader.settle.gameState(GameState.LOGGED_IN); // varbits still on their way
		loading.upload.syncPicks();
		assertEquals("Still loading your progress. Try again in a few seconds.", loading.view.last());
		await(() -> loading.server.count() == 1);
		assertEquals("only the suggestions are fetched", "GET", loading.server.request(0).method());
	}

	@Test
	public void suggestionsAreFetchedOnlyForAnAccountWithUploadsOnAndItsKey()
	{
		Rig off = rig();
		off.settings.auto = false;
		off.upload.fetchPicks();
		assertEquals(0, off.server.count());

		Rig noKey = rig();
		noKey.keys.current = null;
		noKey.upload.fetchPicks();
		assertEquals(0, noKey.server.count());

		Rig changing = rig();
		changing.upload.lock(); // the old id is on its way out: a 404 for it would empty the panel
		changing.upload.fetchPicks();
		assertEquals(0, changing.server.count());
	}

	@Test
	public void suggestionsFromTheWebsiteReachThePanelAndTheAlerts()
	{
		Rig r = rig();
		r.server.answer = req -> new Reply(200, "{\"picksAt\":123,\"uploadedAt\":5,\"goals\":[]}", null);
		r.upload.fetchPicks();
		await(() -> !r.view.picksAt.isEmpty());
		assertEquals(Long.valueOf(123), r.view.picksAt.get(0));
		r.clientThread.runAll();
		assertEquals(1, r.alerts.watched);
	}

	@Test
	public void aReplyForAStoppedPluginOrAnotherAccountIsIgnored() throws Exception
	{
		Rig stopped = rig();
		stopped.server.gate = new CountDownLatch(1);
		stopped.upload.fetchPicks();
		await(() -> stopped.server.count() == 1);
		stopped.upload.stop();
		stopped.server.gate.countDown();
		Thread.sleep(300); // the reply is handled on another thread; there is nothing to wait on when it is ignored
		assertTrue(stopped.view.picksAt.isEmpty());

		Rig other = rig();
		other.server.gate = new CountDownLatch(1);
		other.upload.fetchPicks();
		await(() -> other.server.count() == 1);
		other.keys.current = "AnotherKey_0123456789-abcdefghijklmnopqrstuvwxyz"; // a different account logged in
		other.server.gate.countDown();
		Thread.sleep(300);
		assertTrue(other.view.picksAt.isEmpty());
	}

	@Test
	public void aStoppedPluginDoesNotAskForSuggestionsAfterAnUploadReplies() throws Exception
	{
		Rig r = rig();
		r.server.gate = new CountDownLatch(1);
		r.upload.sync(false);
		await(() -> r.server.count() == 1);
		int before = r.upload.session();
		r.upload.stop();
		assertNotEquals(before, r.upload.session());
		r.server.gate.countDown();
		await(() -> r.view.said("Uploaded at"));
		r.clientThread.runAll();
		assertEquals("no suggestions request after stop", 1, r.server.count());
	}

	@Test
	public void anInvalidServerAddressIsReportedNotThrown()
	{
		Rig r = rig();
		r.settings.server = "not a url";
		r.upload.sync(false);
		await(() -> r.view.said("The upload server address isn't valid."));
		assertFalse("not stuck on Uploading", r.upload.busy());
		r.upload.fetchPicks(); // quietly nothing
	}

	@Test
	public void forgettingUploadedStateClearsTheSuggestionsAndGoals()
	{
		Rig r = rig();
		r.upload.forgetUploadedState();
		assertEquals(1, r.alerts.forgotten);
		assertEquals(Long.valueOf(0), r.view.picksAt.get(0));
	}
}
