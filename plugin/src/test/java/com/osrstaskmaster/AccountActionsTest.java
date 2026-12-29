package com.osrstaskmaster;

import static com.osrstaskmaster.UploadFakes.KEY;
import static com.osrstaskmaster.UploadFakes.PROFILE_KEY;
import static com.osrstaskmaster.UploadFakes.await;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.osrstaskmaster.UploadFakes.Reply;
import com.osrstaskmaster.UploadFakes.Rig;
import okhttp3.Request;
import org.junit.Test;

/**
 * What the player does with their uploaded account from the panel: goals, links, deleting. Runs
 * the real AccountActions with a recording panel and a pretend upload server (see UploadFakes).
 */
public class AccountActionsTest
{
	private static Picks.Pick pick(String id, String title)
	{
		Picks.Pick p = new Picks.Pick();
		p.id = id;
		p.title = title;
		return p;
	}

	private static Rig rigAnswering(int code, String body)
	{
		Rig r = new Rig();
		r.server.answer = req -> new Reply(code, body, null);
		return r;
	}

	// ---- Make it a goal ------------------------------------------------------------------------

	@Test
	public void makeItAGoalSendsTheSuggestionAndTheEditToken()
	{
		Rig r = rigAnswering(200, "{\"added\":true}");
		r.actions.makeGoal(pick("clog:Fire cape", "Fire cape"));
		await(() -> r.view.said("New goal: Fire cape"));
		Request req = r.server.request(0);
		assertEquals("POST", req.method());
		assertEquals("http://upload.test/v1/goals/" + UploadKeys.deriveId(KEY), req.url().toString());
		assertEquals(UploadKeys.deriveEditToken(KEY), req.header("X-Edit-Token"));
		assertNull("the edit token is not the upload key", req.header("Authorization"));
		assertEquals("{\"pick\":\"clog:Fire cape\"}", r.server.bodies.get(0));
		assertEquals("clog:Fire cape", r.view.goals.get(0));
		assertTrue(r.view.said("Adding goal..."));
	}

	@Test
	public void aSuggestionThatIsAlreadyAGoalSaysSo()
	{
		Rig r = rigAnswering(200, "{\"added\":false}");
		r.actions.makeGoal(pick("a", "Zulrah"));
		await(() -> r.view.said("Already a goal: Zulrah."));
		assertEquals("a", r.view.goals.get(0));
	}

	@Test
	public void aRefusedGoalShowsTheServersReasonAndNoGoal()
	{
		Rig r = rigAnswering(403, "{\"error\":\"Wrong edit token\"}");
		r.actions.makeGoal(pick("a", "Zulrah"));
		await(() -> r.view.said("Couldn't add the goal: Wrong edit token"));
		assertTrue(r.view.goals.isEmpty());

		Rig bare = rigAnswering(500, "not json");
		bare.actions.makeGoal(pick("a", "Zulrah"));
		await(() -> bare.view.said("Couldn't add the goal: server error 500"));
	}

	@Test
	public void anUnreachableServerIsNamedWhenAddingAGoal()
	{
		Rig r = new Rig();
		r.server.answer = req -> null;
		r.actions.makeGoal(pick("a", "Zulrah"));
		await(() -> r.view.said("Couldn't reach the upload server (http://upload.test), so the goal wasn't added."));
		assertTrue(r.view.goals.isEmpty());
	}

	@Test
	public void makeItAGoalNeedsUploadsOnAndAKey()
	{
		Rig off = new Rig();
		off.settings.auto = false;
		off.actions.makeGoal(pick("a", "Zulrah"));
		assertEquals("Turn on Automatic upload in the plugin settings and log in first.", off.view.last());
		assertEquals(0, off.server.count());

		Rig noKey = new Rig();
		noKey.keys.current = null;
		noKey.actions.makeGoal(pick("a", "Zulrah"));
		assertEquals(0, noKey.server.count());

		Rig bad = new Rig();
		bad.settings.server = "not a url";
		bad.actions.makeGoal(pick("a", "Zulrah"));
		assertEquals("The upload server address isn't valid.", bad.view.last());
	}

	// ---- Links -----------------------------------------------------------------------------------

	@Test
	public void theShareLinkCarriesTheIdAndNeverTheEditToken()
	{
		Rig r = new Rig();
		r.actions.copyShareLink();
		await(() -> r.view.said("Share link copied."));
		assertEquals(1, r.copied.size());
		assertEquals("https://site.test/#id=" + UploadKeys.deriveId(KEY), r.copied.get(0));
		assertFalse(r.copied.get(0).contains("edit"));
		assertFalse(r.copied.get(0).contains(KEY));
	}

	@Test
	public void aBusyClipboardIsReportedAndNothingIsCopied()
	{
		Rig r = new Rig();
		r.clipboardBusy = true;
		r.actions.copyShareLink();
		await(() -> r.view.said("Couldn't use the clipboard"));
		assertTrue(r.copied.isEmpty());
	}

	@Test
	public void theShareLinkNeedsUploadsOnAndAKey()
	{
		Rig off = new Rig();
		off.settings.auto = false;
		off.actions.copyShareLink();
		assertEquals("Turn on Automatic upload in the plugin settings and log in first.", off.view.last());
		assertTrue(off.copied.isEmpty());
	}

	@Test
	public void openWebsiteOpensTheOwnersLinkOnlyWithUploadsOn()
	{
		Rig r = new Rig();
		r.actions.openWebsite();
		assertEquals("https://site.test/#id=" + UploadKeys.deriveId(KEY) + "&edit=" + UploadKeys.deriveEditToken(KEY), r.browsed.get(0));

		Rig off = new Rig();
		off.settings.auto = false;
		off.actions.openWebsite();
		assertEquals("the plain site, no link", "https://site.test/", off.browsed.get(0));

		Rig noKey = new Rig();
		noKey.keys.current = null;
		noKey.actions.openWebsite();
		assertEquals("https://site.test/", noKey.browsed.get(0));
	}

	@Test
	public void openingASuggestionAddsItsIdEncodedForAnAddress()
	{
		Rig r = new Rig();
		r.actions.openWebsiteOn("clog:Fire cape&x=1");
		String link = r.browsed.get(0);
		assertTrue(link, link.endsWith("&focus=clog%3AFire%20cape%26x%3D1"));
		assertFalse("no raw space or &x=1 in the focus", link.contains("Fire cape") || link.contains("&x=1"));
	}

	// ---- Reset my links ----------------------------------------------------------------------------

	@Test
	public void resettingLinksMovesToANewKeyOnlyOnceTheServerSaidYes()
	{
		Rig r = rigAnswering(200, "{\"ok\":true}");
		r.actions.resetLinks();
		await(() -> r.view.said("Your links were reset."));
		Request req = r.server.request(0);
		assertEquals("http://upload.test/v1/profile/rotate", req.url().toString());
		assertEquals("Bearer " + KEY, req.header("Authorization"));
		String newKey = r.keys.stored(PROFILE_KEY);
		assertNotEquals("a new key", KEY, newKey);
		assertEquals("{\"newKey\":\"" + newKey + "\"}", r.server.bodies.get(0));
		assertEquals(newKey, r.keys.current);
		assertFalse("uploads may start again", r.upload.busy());

		r.clientThread.runAll(); // the suggestions are fetched under the new links
		await(() -> r.server.count() == 2);
		assertTrue(r.server.request(1).url().toString().endsWith("/v1/picks/" + UploadKeys.deriveId(newKey)));
	}

	@Test
	public void aProfileTheServerNeverHadStillGetsNewLinks()
	{
		Rig r = rigAnswering(404, "{}");
		r.actions.resetLinks();
		await(() -> r.view.said("Your links were reset."));
		assertNotEquals(KEY, r.keys.current);
	}

	@Test
	public void aRefusedOrUnreachableResetChangesNothing()
	{
		Rig refused = rigAnswering(500, "{}");
		refused.actions.resetLinks();
		await(() -> refused.view.said("The server couldn't reset your links (error 500). Nothing was changed."));
		assertEquals(KEY, refused.keys.current);
		assertFalse(refused.upload.busy());

		Rig down = new Rig();
		down.server.answer = req -> null;
		down.actions.resetLinks();
		await(() -> down.view.said("Couldn't reach the upload server, so your links weren't changed."));
		assertEquals(KEY, down.keys.current);
		assertFalse(down.upload.busy());
	}

	@Test
	public void theNewKeyGoesToTheAccountThatAskedEvenIfAnotherLogsInMeanwhile()
	{
		Rig r = new Rig();
		r.server.gate = new java.util.concurrent.CountDownLatch(1);
		r.server.answer = req -> new Reply(200, "{}", null);
		r.actions.resetLinks();
		await(() -> r.server.count() == 1);
		r.keys.profileKey = "rsprofile.other"; // another account is now the logged-in one
		r.server.gate.countDown();
		await(() -> r.view.said("Your links were reset."));
		assertNotEquals("kept under the account that asked", KEY, r.keys.stored(PROFILE_KEY));
		assertNull("not under the other one", r.keys.stored("rsprofile.other"));
	}

	@Test
	public void resettingNeedsAKeyUploadsOnAndNoUploadInProgress()
	{
		Rig noKey = new Rig();
		noKey.keys.current = null;
		noKey.actions.resetLinks();
		assertEquals("Nothing has been uploaded for this account, so there are no links to reset.", noKey.view.last());
		assertEquals(0, noKey.server.count());

		Rig busy = new Rig();
		busy.upload.lock();
		busy.actions.resetLinks();
		assertEquals("An upload is in progress. Try Reset my links again in a moment.", busy.view.last());
		assertEquals(0, busy.server.count());
	}

	// ---- Delete uploaded data ----------------------------------------------------------------------

	@Test
	public void deletingRemovesTheServerCopyTurnsUploadsOffAndRetiresTheKey()
	{
		Rig r = rigAnswering(200, "{\"ok\":true,\"deleted\":true}");
		r.hiscore[0] = true;
		r.actions.deleteUploadedData();
		await(() -> r.view.said("Your uploaded profile and goals were deleted, and Automatic upload is off."));
		Request req = r.server.request(0);
		assertEquals("DELETE", req.method());
		assertEquals("http://upload.test/v1/profile", req.url().toString());
		assertEquals("Bearer " + KEY, req.header("Authorization"));
		assertTrue(r.settings.endedTestUpload);
		assertTrue(r.settings.switchedOff);
		assertFalse("uploads on again later mustn't list the name again", r.hiscore[0]);
		assertNull("the old key is gone, so the next upload makes a new one", r.keys.stored(PROFILE_KEY));
		assertFalse("uploads are free again, but off", r.upload.busy());

		r.clientThread.runAll();
		assertEquals("suggestions and goals from the server are forgotten", 1, r.alerts.forgotten);
		assertEquals("the panel hides the upload parts and Delete", "false/false", r.view.uploadModes.get(r.view.uploadModes.size() - 1));
	}

	@Test
	public void aFailedDeleteKeepsTheKeyAndTheSetting()
	{
		Rig refused = rigAnswering(500, "{}");
		refused.hiscore[0] = true;
		refused.actions.deleteUploadedData();
		await(() -> refused.view.said("The server couldn't delete your data (error 500). Try again later."));
		assertEquals(KEY, refused.keys.stored(PROFILE_KEY));
		assertFalse(refused.settings.switchedOff);
		assertTrue(refused.hiscore[0]);
		assertFalse(refused.upload.busy());

		Rig down = new Rig();
		down.server.answer = req -> null;
		down.actions.deleteUploadedData();
		await(() -> down.view.said("Couldn't reach the upload server, so nothing was deleted."));
		assertEquals(KEY, down.keys.stored(PROFILE_KEY));
		assertFalse(down.upload.busy());
	}

	@Test
	public void deletingNeedsAKeyAndNoUploadInProgress()
	{
		Rig noKey = new Rig();
		noKey.keys.current = null;
		noKey.actions.deleteUploadedData();
		assertEquals("Nothing has been uploaded for this account.", noKey.view.last());
		assertEquals(0, noKey.server.count());

		Rig busy = new Rig();
		busy.upload.lock();
		busy.actions.deleteUploadedData();
		assertEquals("An upload is in progress. Try Delete uploaded data again in a moment.", busy.view.last());
		assertEquals(0, busy.server.count());
	}

	@Test
	public void theUploadPartsFollowTheSettingAndWhetherThereIsAKey()
	{
		Rig r = new Rig();
		r.actions.showUploadMode();
		r.settings.auto = false;
		r.actions.showUploadMode();
		r.keys.current = null;
		r.actions.showUploadMode();
		assertEquals("[true/true, false/true, false/false]", r.view.uploadModes.toString());
	}
}
