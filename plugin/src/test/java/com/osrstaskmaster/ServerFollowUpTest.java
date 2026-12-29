package com.osrstaskmaster;

import com.osrstaskmaster.UploadFakes.Reply;
import com.osrstaskmaster.UploadFakes.Rig;
import java.util.concurrent.CountDownLatch;
import okhttp3.Request;
import org.junit.Test;

import static com.osrstaskmaster.UploadFakes.KEY;
import static com.osrstaskmaster.UploadFakes.PROFILE_KEY;
import static com.osrstaskmaster.UploadFakes.await;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Telling the server that Automatic upload is off, and settling a link reset whose answer was lost. */
public class ServerFollowUpTest
{
	private static final long LATER = 6 * 60_000L;

	/** A player who has Automatic upload off; the service knows them and has them on the hiscores or not. */
	private static Rig off(boolean listed)
	{
		Rig r = new Rig();
		r.settings.auto = false;
		r.hiscore[0] = listed;
		r.server.answer = req -> new Reply(200, "{\"ok\":true,\"found\":true,\"listed\":" + listed + "}", null);
		return r;
	}

	private static void settled(Rig r, int requests)
	{
		await(() -> r.server.count() >= requests && !r.upload.busy());
		assertEquals(requests, r.server.count());
	}

	// ---- Automatic upload switched off ----------------------------------------------------------

	@Test
	public void switchingUploadsOffTellsTheServerOnceAndSaysWhatStays()
	{
		Rig r = off(true);
		r.configChanged("autoUpload");
		r.clientThread.runAll();
		settled(r, 1);
		Request req = r.server.request(0);
		assertEquals("POST", req.method());
		assertEquals("http://upload.test/v1/profile/off", req.url().toString());
		assertEquals("Bearer " + KEY, req.header("Authorization"));
		assertEquals("{\"hiscore\":true}", r.server.bodies.get(0));
		String said = r.view.last();
		for (String part : new String[]{"public page is down", "stay on the hiscores", "Private links still work", "Delete my uploaded data"})
		{
			assertTrue(said, said.contains(part));
		}
		r.later = LATER;
		r.followUp.tick();
		r.followUp.now();
		settled(r, 1);
	}

	@Test
	public void aPlayerWhoSwitchedOffBeforeThisVersionIsToldOfOnTheNextTick()
	{
		Rig r = off(false);
		r.followUp.tick();
		settled(r, 1);
		assertEquals("{\"hiscore\":false}", r.server.bodies.get(0));
		assertFalse("not on the hiscores, so nothing about them", r.view.last().contains("hiscores"));
	}

	@Test
	public void leavingTheHiscoresWorksWithUploadsAlreadyOff()
	{
		Rig r = off(true);
		r.followUp.tick();
		settled(r, 1);
		r.server.answer = req -> new Reply(200, "{\"ok\":true,\"found\":true,\"listed\":false}", null);
		r.setHiscore(false);
		r.clientThread.runAll();
		settled(r, 2);
		assertEquals("{\"hiscore\":false}", r.server.bodies.get(1));
		assertTrue(r.view.last(), r.view.last().startsWith("Your name is off the hiscores."));
	}

	@Test
	public void offlineItIsTriedAgainLaterAndSaidOnce()
	{
		Rig r = off(true);
		java.util.function.Function<Request, Reply> works = r.server.answer;
		r.server.answer = req -> null;
		r.followUp.tick();
		settled(r, 1);
		assertTrue(r.view.last(), r.view.last().startsWith("Couldn't tell the upload server"));
		r.followUp.tick();
		settled(r, 1); // not at every tick
		r.later = LATER;
		r.followUp.tick();
		settled(r, 2);
		assertEquals("said once", 1, r.view.statuses.size());
		r.server.answer = works;
		r.later = 2 * LATER;
		r.followUp.tick();
		settled(r, 3);
		assertTrue(r.view.last(), r.view.last().startsWith("Automatic upload is off."));
	}

	@Test
	public void aServiceWithoutThisRequestIsAskedAgainLater()
	{
		Rig r = off(true);
		r.server.answer = req -> new Reply(404, "{\"error\":\"Not found\"}", null);
		r.followUp.tick();
		settled(r, 1);
		assertNull("not taken as done", r.keys.offTold(PROFILE_KEY));
	}

	@Test
	public void nothingIsSentWithUploadsOnOrWithoutAKey()
	{
		Rig on = new Rig();
		on.followUp.tick();
		assertEquals(0, on.server.count());

		Rig noKey = off(true);
		noKey.keys.set(PROFILE_KEY, null);
		noKey.followUp.tick();
		assertEquals(0, noKey.server.count());
		assertNull("and no key is made for it", noKey.keys.stored(PROFILE_KEY));
	}

	@Test
	public void itWaitsForAnUploadOnItsWayWhichWouldOtherwiseLandAfterIt()
	{
		Rig r = off(true);
		r.upload.lock();
		r.followUp.now();
		assertEquals(0, r.server.count());
		r.upload.unlock();
		r.followUp.tick();
		settled(r, 1);
	}

	@Test
	public void uploadingAgainMeansTheNextSwitchOffIsToldToo()
	{
		Rig r = off(true);
		r.followUp.tick();
		settled(r, 1);
		r.settings.auto = true;
		r.server.answer = req -> new Reply(200, "{\"ok\":true,\"found\":true,\"listed\":true,\"public\":true}", null);
		r.upload.sync(true);
		settled(r, 2);
		assertNull(r.keys.offTold(PROFILE_KEY));
		r.settings.auto = false;
		r.followUp.now();
		await(() -> r.server.requests.stream().filter(q -> q.url().toString().endsWith("/off")).count() == 2);
	}

	// ---- A link reset whose answer was lost -------------------------------------------------------

	/** The service, holding one profile under a key; `lose` drops an answer before or after it acted. */
	private static final class Service
	{
		volatile String key = KEY;
		volatile String lose = "";

		Reply answer(Request req, String body)
		{
			if (!req.url().toString().endsWith("/rotate"))
			{
				return new Reply(200, "{\"ok\":true}", null);
			}
			if (lose.equals("before"))
			{
				return null;
			}
			boolean known = req.header("Authorization").equals("Bearer " + key);
			if (known)
			{
				key = body.replaceAll(".*\"newKey\":\"([^\"]+)\".*", "$1");
			}
			return lose.equals("after") ? null : new Reply(known ? 200 : 404, "{}", null);
		}
	}

	private static Rig withService(Service service)
	{
		Rig r = new Rig();
		r.server.answer = req ->
		{
			synchronized (r.server.requests)
			{
				return service.answer(req, r.server.bodies.get(r.server.requests.indexOf(req)));
			}
		};
		return r;
	}

	private static void lostAnswer(String when)
	{
		Service service = new Service();
		service.lose = when;
		Rig r = withService(service);
		r.actions.resetLinks();
		settled(r, 1);
		String newKey = r.keys.pending(PROFILE_KEY);
		assertNotNull("kept before it was sent", newKey);
		assertEquals("not used until the server has answered", KEY, r.keys.stored(PROFILE_KEY));
		assertTrue(r.view.last(), r.view.last().startsWith("The upload server hasn't confirmed your new links"));

		// Nothing goes out under either key, and no link is handed out.
		r.upload.sync(true);
		r.upload.settingsChanged();
		r.upload.fetchPicks();
		r.actions.copyShareLink();
		r.actions.openWebsite();
		r.clientThread.runAll();
		assertTrue(r.copied.isEmpty());
		assertEquals("https://site.test/", r.browsed.get(0));
		await(() -> !r.upload.busy());
		assertTrue(r.server.requests.stream().allMatch(q -> q.url().toString().endsWith("/rotate")));

		service.lose = "";
		r.later = LATER;
		r.followUp.tick();
		await(() -> KEY != r.keys.stored(PROFILE_KEY) && !r.upload.busy());
		assertEquals("the key the server knows", service.key, r.keys.stored(PROFILE_KEY));
		assertEquals("the same new key all along", newKey, service.key);
		assertNull(r.keys.pending(PROFILE_KEY));
		assertTrue(r.view.said("Your links were reset."));
	}

	@Test
	public void theAnswerLostAfterTheServerChangedTheKey()
	{
		lostAnswer("after");
	}

	@Test
	public void theRequestLostBeforeTheServerChangedAnything()
	{
		lostAnswer("before");
	}

	@Test
	public void aServerErrorIsSettledLaterAndUploadsThenUseTheNewKey()
	{
		Rig r = new Rig();
		r.server.answer = req -> new Reply(500, "{}", null);
		r.actions.resetLinks();
		settled(r, 1);
		String newKey = r.keys.pending(PROFILE_KEY);
		assertNotNull(newKey);
		r.upload.settingsChanged(); // due, but it has to wait
		assertEquals(1, r.server.count());
		r.server.answer = req -> new Reply(200, "{\"ok\":true}", null);
		r.later = LATER;
		r.followUp.tick();
		await(() -> newKey.equals(r.keys.stored(PROFILE_KEY)) && !r.upload.busy());
		r.upload.tick();
		await(() -> r.server.requests.stream().anyMatch(q -> q.method().equals("PUT")));
		Request put = r.server.requests.stream().filter(q -> q.method().equals("PUT")).findFirst().get();
		assertEquals("Bearer " + newKey, put.header("Authorization"));
	}

	@Test
	public void theNewKeyIsKeptBeforeTheRequestGoesOut()
	{
		Rig r = new Rig();
		r.server.gate = new CountDownLatch(1);
		r.actions.resetLinks();
		assertNotNull(r.keys.pending(PROFILE_KEY));
		assertNotEquals(KEY, r.keys.pending(PROFILE_KEY));
		r.server.gate.countDown();
		await(() -> r.keys.pending(PROFILE_KEY) == null);
	}

	// ---- Show my profile publicly switched off -----------------------------------------------------

	@Test
	public void goingPrivateOffersToResetTheLinksAndNeverDoesItByItself()
	{
		Rig r = new Rig(false);
		r.configChanged("publicProfile");
		assertEquals(1, r.view.resetOffers);
		assertNull(r.keys.pending(PROFILE_KEY));
		assertEquals(KEY, r.keys.stored(PROFILE_KEY));

		Rig on = new Rig(true);
		on.configChanged("publicProfile");
		assertEquals("switched on: nothing to offer", 0, on.view.resetOffers);

		Rig off = off(true);
		off.configChanged("publicProfile");
		assertEquals("uploads are off", 0, off.view.resetOffers);
	}
}
