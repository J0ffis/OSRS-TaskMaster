package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import javax.inject.Inject;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.Client;
import net.runelite.api.GameState;
import net.runelite.client.callback.ClientThread;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Keeps the profile up to date: when to take one, saving it to the profile file, and (with
 * Automatic upload on) sending it to the upload service and fetching the website's suggestions
 * back. It owns the state the timing depends on (what changed, what is in flight, what to retry).
 *
 * <p>Threads: methods say where they run. State read on the client thread is only changed there;
 * network replies reach it through {@code clientThread.invokeLater} ({@link #markDirty},
 * {@link #fetchPicks}, {@link #retryLater}). The few fields touched from reply threads are volatile.
 * What the player does with their account (links, goals, delete) is in {@link AccountActions}.
 */
@Slf4j
@Singleton
class UploadService
{
	@Inject private Client client;
	@Inject private ClientThread clientThread;
	@Inject private OkHttpClient httpClient;
	@Inject private Gson gson;
	@Inject private ScheduledExecutorService executor;
	@Inject private TaskMasterConfig config;
	@Inject private UploadSettings settings;
	@Inject private UploadKeyStore keys;
	@Inject private UploadApi api;
	@Inject private ProfileReader reader;
	@Inject private ProfileFiles files;
	@Inject private CompletionAlerts alerts;

	private UploadView panel;
	/** The time in milliseconds; the tests move it. */
	java.util.function.LongSupplier clock = System::currentTimeMillis;

	/** Something changed since the last update: a profile is due (client thread). */
	private boolean dirty;
	/**
	 * Part of what changed is important (a level, quest, diary, combat task, collection log slot,
	 * finished Slayer task): the profile goes out after the normal gap. When only routine things
	 * changed (kill counts, Slayer progress, bank counts) it waits for the longer one. Leaving the
	 * world sends it either way. Client thread.
	 */
	private boolean important;
	/** Routine changes wait this many times the normal gap, but never more than an hour. */
	private static final int ROUTINE_GAP_FACTOR = 3;
	private static final long ROUTINE_GAP_MAX_MS = 60 * 60_000L;
	/**
	 * An upload setting changed: send a profile as soon as one can go (logged in, settled, nothing
	 * on its way), without the usual wait between updates. Client thread.
	 */
	private boolean settingsDue;
	/** The last upload carried such a change: if it fails, the change is due again as soon as the backoff allows. Client thread. */
	private boolean settingsSent;
	/** A new account's first profile goes out as soon as its login has settled. */
	private boolean firstSyncPending;
	/**
	 * While something has changed since the last update: a recent copy of the profile, taken at
	 * most once a minute, which logging out or hopping sends (the game can't be read by then).
	 */
	private Pending pending;
	private long pendingAt;
	private static final long PENDING_EVERY_MS = 60_000L;
	/** An upload the server asked to send again shortly (it came too soon after the last one). */
	private volatile Upload retry;
	private boolean retryScheduled;
	private long lastSyncAt;
	private volatile boolean inFlight;
	/** The website saves a new list whenever it's open; the panel asks for it this often too. */
	private static final long PICKS_REFRESH_MS = 5 * 60_000L;
	private long lastPicksFetchAt;
	/** When the website last saved its suggestions, as far as this plugin knows (-1: not asked yet). */
	private volatile long knownPicksAt = -1;
	/**
	 * Waits out failures: after the service fails, nothing automatic goes to it until the wait is
	 * over (see {@link UploadBackoff}). Client thread; package-private for the tests.
	 */
	final UploadBackoff backoff = new UploadBackoff();
	/** The player has been told the upload is queued, and not yet that it went through. */
	private boolean outageNotified;
	/** The Sync button works at most this often: each click costs the service a request. */
	private static final long MANUAL_SYNC_COOLDOWN_MS = 30_000L;
	private long lastManualSyncAt;
	/**
	 * Bumped when the plugin stops: replies to requests sent before then are ignored where they
	 * would only refresh the panel or the alerts (key and setting changes still apply).
	 */
	private volatile int session;
	/** A link reset or a delete is on its way: the current id is about to stop working. */
	private volatile boolean linksChanging;

	void bind(UploadView panel)
	{
		this.panel = panel;
	}

	/** The number replies are checked against: it changes when the plugin stops. */
	int session()
	{
		return session;
	}

	/** Something important changed: a profile is due after the normal gap. Client thread. */
	void changed()
	{
		dirty = true;
		important = true;
	}

	/** Only routine progress changed (kill counts, Slayer progress, bank counts): a profile is due after the longer gap. Client thread. */
	void changedRoutine()
	{
		dirty = true;
	}

	/** How long after the last update this kind of change may go out. */
	private long gapMs(boolean forImportant)
	{
		long gap = config.minMinutesBetweenSyncs() * 60_000L;
		return forImportant ? gap : Math.max(gap, Math.min(gap * ROUTINE_GAP_FACTOR, ROUTINE_GAP_MAX_MS));
	}

	/**
	 * A setting the server acts on changed (public, hiscores, bank counts...): upload now. Switched
	 * at the login screen, while a login loads or during another upload, it goes from the first
	 * {@link #tick} that can send it, so the change is never lost. Client thread.
	 */
	void settingsChanged()
	{
		dirty = true;
		settingsDue = true;
		sync(true);
	}

	/** A different account logged in: nothing kept for the last one is sent, and its first profile is due. */
	void newAccount()
	{
		pending = null;
		firstSyncPending = true;
	}

	/** The plugin is stopping. */
	void stop()
	{
		session++;
		firstSyncPending = false;
		pending = null;
		retry = null;
		retryScheduled = false;
		dirty = false;
		important = false;
		settingsDue = false;
		settingsSent = false;
		backoff.succeeded();
		outageNotified = false;
		// inFlight stays: a request still on its way clears it when its reply comes, and until
		// then nothing may start another (a delete must not race an upload).
	}

	/** The login's varbits are in. After a hop or a reconnect nothing has changed, so only a new account's login sends one. */
	void onSettled()
	{
		if (firstSyncPending)
		{
			firstSyncPending = false;
			if (config.autoSync())
			{
				sync(false);
			}
			if (settings.autoUpload() && !backoff.blocked(clock.getAsLong()))
			{
				fetchPicks();
			}
		}
	}

	/** Every game tick once the login has settled: the throttle for updates, list refreshes and the kept copy. Client thread. */
	void tick()
	{
		long now = clock.getAsLong();
		// While the service is failing, nothing automatic goes to it (the progress stays due).
		boolean waiting = backoff.blocked(now);
		if (settingsDue && !waiting && settings.autoUpload() && !held())
		{
			sync(true);
		}
		else if (dirty && config.autoSync() && now - lastSyncAt >= gapMs(important) && !waiting)
		{
			sync(false);
		}
		// A list the website saved since the last upload (it was opened, or redrew its cards)
		// would otherwise wait for the next upload or a Sync click.
		else if (!inFlight && !waiting && settings.autoUpload() && now - lastPicksFetchAt >= PICKS_REFRESH_MS)
		{
			fetchPicks();
		}
		if (dirty && config.autoSync() && now - pendingAt >= PENDING_EVERY_MS)
		{
			keepPending();
		}
	}

	/**
	 * Whether uploads have to wait: a request is on its way, or a link reset hasn't been answered, so
	 * nobody knows which key the server goes by ({@link ServerFollowUp} finds out).
	 */
	private boolean held()
	{
		return inFlight || keys.pending(keys.profileKey()) != null;
	}

	/** An upload to send now: from here on the server has to be told again if uploads are switched off. */
	private Upload newUpload(String key, String profileKey, long account, Map<String, Object> snap)
	{
		if (keys.offTold(profileKey) != null)
		{
			keys.setOffTold(profileKey, null);
		}
		return new Upload(key, profileKey, account, config.publicProfile(), config.hiscore(), snap);
	}

	/** Whether an upload or a delete is on its way. */
	boolean busy()
	{
		return inFlight;
	}

	/** A link reset or delete starts: no upload may start until {@link #unlock}. */
	void lock()
	{
		inFlight = true;
		linksChanging = true;
	}

	void unlock()
	{
		linksChanging = false;
		inFlight = false;
	}

	private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm");

	/** The time of day for status lines such as "Uploaded at 14:05". */
	static String now()
	{
		return LocalTime.now().format(CLOCK);
	}

	/**
	 * The profile as JSON, made once and off the client thread (a full profile is a few hundred
	 * KB): saved to the file, uploaded when {@code u} is given, and with {@code apply} judged for
	 * the panel and the completion alerts back on the client thread. Client thread.
	 */
	private void publish(Map<String, Object> snap, Upload u, boolean manual, boolean apply)
	{
		String name = ProfileFiles.fileLabelOf(snap);
		int s = session;
		if (u != null)
		{
			uploading(manual);
		}
		executor.execute(() ->
		{
			try
			{
				long started = System.nanoTime();
				JsonObject tree = gson.toJsonTree(snap).getAsJsonObject();
				String json = gson.toJson(tree);
				if (log.isDebugEnabled())
				{
					log.debug("OSRS TaskMaster: profile JSON ({} KB) made in {} ms", json.length() / 1024, (System.nanoTime() - started) / 1_000_000);
				}
				files.write(json, name);
				if (apply)
				{
					clientThread.invokeLater(() ->
					{
						if (s == session)
						{
							alerts.applyProfile(tree);
						}
					});
				}
				if (u != null)
				{
					u.profileJson = json;
					sendNow(u, manual);
				}
			}
			catch (RuntimeException ex)
			{
				// Never leave uploads blocked behind one that didn't start.
				log.warn("OSRS TaskMaster: couldn't save or upload the profile", ex);
				if (u != null)
				{
					inFlight = false;
				}
			}
		});
	}

	/** Automatic update: refresh the profile file, and upload it if Automatic upload is on. Client thread. */
	void sync(boolean manual)
	{
		Map<String, Object> snap = reader.snapshot();
		if (snap == null)
		{
			return;
		}
		boolean wasImportant = important;
		dirty = false;
		important = false;
		lastSyncAt = clock.getAsLong();
		pending = null; // this one is newer
		Upload u = null;
		if (!settings.autoUpload())
		{
			panel.setStatus("Profile up to date (" + UploadService.now() + "). Click Copy my profile to use it on the website.", true);
		}
		else if (LeagueInfo.sharesMainProfile(client))
		{
			// RuneLite files this league under the main account, so its key is the main account's: not uploaded.
			settingsDue = false;
			panel.setStatus("This league isn't known to your RuneLite version yet, so it isn't uploaded (it would replace your main profile). Update RuneLite.", false);
		}
		else if (held() || (!manual && backoff.blocked(clock.getAsLong())))
		{
			dirty = true; // goes with the next one (or when the service is back)
			important = wasImportant;
		}
		else
		{
			settingsSent = settingsDue;
			settingsDue = false;
			u = newUpload(keys.get(true), keys.profileKey(), client.getAccountHash(), snap);
		}
		// The panel drops suggestions this profile shows finished, without waiting for the website.
		publish(snap, u, manual, true);
	}

	/** Keep a copy of the profile while something has changed since the last update. Client thread. */
	private void keepPending()
	{
		Map<String, Object> snap = reader.snapshot();
		if (snap == null)
		{
			return;
		}
		pendingAt = clock.getAsLong();
		// The key is read now: once logged out, the account's own settings may not be readable.
		pending = new Pending(snap, settings.autoUpload() && !LeagueInfo.sharesMainProfile(client) ? keys.get(true) : null, keys.profileKey(), client.getAccountHash());
	}

	/**
	 * Logging out, hopping or a lost connection: the progress made since the last update would
	 * otherwise wait for the next login. Save and upload the copy kept while playing (at most a
	 * minute old). Client thread.
	 */
	void flushPending()
	{
		Pending p = pending;
		pending = null;
		if (p == null || !dirty || !config.autoSync())
		{
			return;
		}
		boolean wasImportant = important;
		dirty = false;
		important = false;
		lastSyncAt = clock.getAsLong();
		Upload u = null;
		if (p.key != null && settings.autoUpload())
		{
			if (inFlight || keys.pending(p.profileKey) != null)
			{
				dirty = true; // goes out after the next login
				important = wasImportant;
			}
			else
			{
				settingsSent = false; // a change still due stays due in settingsDue
				u = newUpload(p.key, p.profileKey, p.account, p.snap);
			}
		}
		// Not judged for alerts: the player has just left the world.
		publish(p.snap, u, false, false);
	}

	/**
	 * The service didn't take a request (unreachable, an error, busy): the progress is due again,
	 * and nothing automatic goes to the service until the backoff wait is over. The first failure
	 * of a run tells the player in the chat that the upload is queued ({@code announce} is false
	 * for the quiet suggestions fetch). {@code serverWaitMs} is what the server asked for. Any thread.
	 */
	private void serviceFailed(long serverWaitMs, boolean announce)
	{
		clientThread.invokeLater(() ->
		{
			dirty = true;
			important = true; // it failed: it goes out as soon as the backoff allows, not after the routine gap
			backoff.failed(clock.getAsLong(), Math.random(), serverWaitMs);
			if (announce && settingsSent)
			{
				// It carried a settings change (leaving the hiscores, going private): that doesn't
				// wait for the gap between updates either.
				settingsSent = false;
				settingsDue = true;
			}
			if (announce && !outageNotified)
			{
				outageNotified = true;
				notice("The upload service is busy right now. Your progress is saved and your upload is queued; it will retry on its own.");
			}
		});
	}

	/**
	 * Too many new players uploaded from this network lately, so this first upload has to wait. The
	 * service is fine, so nothing is said in the game chat: the panel has the reason. Any thread.
	 */
	private void tooManyNewPlayers(int seconds)
	{
		clientThread.invokeLater(() ->
		{
			dirty = true;
			important = true;
			// A little spread, so a household's uploads don't all come back in the same second.
			backoff.waitFor(clock.getAsLong(), seconds * 1000L + (long) (Math.random() * 60_000));
			if (settingsSent)
			{
				settingsSent = false;
				settingsDue = true;
			}
		});
		int minutes = (seconds + 59) / 60;
		panel.setStatus("Several new players have uploaded from your internet connection in the last hour, so yours has to wait. "
			+ "Your profile is saved on this PC and will upload on its own in about " + minutes + (minutes == 1 ? " minute." : " minutes."), false);
	}

	/** The service answered: the backoff is over, and a player who was told about the queue hears it went through. Any thread. */
	private void serviceOk()
	{
		clientThread.invokeLater(() ->
		{
			backoff.succeeded();
			if (outageNotified)
			{
				outageNotified = false;
				notice("The upload service is back. Your queued upload has gone through.");
			}
		});
	}

	/** A line in the game chat (only while logged in; it follows the plugin's chat setting). Client thread. */
	private void notice(String text)
	{
		if (client.getGameState() == GameState.LOGGED_IN)
		{
			alerts.uploadNotice(text);
		}
	}

	/** An upload is starting: nothing else may start until its reply. Any thread. */
	private void uploading(boolean manual)
	{
		inFlight = true;
		panel.setStatus(manual ? "Uploading..." : "Auto-uploading...", true);
	}

	/**
	 * The server keeps uploads at least 30 seconds apart and says when to send again (429). Send
	 * then: the latest progress if still playing on the same account, otherwise this upload as it
	 * was (it may be the one from logging out). Any thread.
	 */
	private void retryLater(Upload u, int seconds)
	{
		retry = u;
		clientThread.invokeLater(() ->
		{
			if (!retryScheduled)
			{
				retryScheduled = true;
				executor.schedule(() -> clientThread.invokeLater(this::sendRetry), seconds, TimeUnit.SECONDS);
			}
		});
	}

	private void sendRetry()
	{
		retryScheduled = false;
		Upload u = retry;
		retry = null;
		if (u == null || !settings.autoUpload())
		{
			return;
		}
		if (reader.settle.settled() && client.getAccountHash() == u.account)
		{
			sync(false);
		}
		else if (!inFlight && keys.pending(u.profileKey) == null)
		{
			send(u, false);
		}
	}

	/** Send an upload made earlier (a retry). Client thread. */
	private void send(Upload u, boolean manual)
	{
		uploading(manual);
		executor.execute(() ->
		{
			try
			{
				sendNow(u, manual);
			}
			catch (RuntimeException ex)
			{
				log.warn("OSRS TaskMaster: couldn't send the upload", ex);
				inFlight = false;
			}
		});
	}

	/**
	 * Build the request and send it; the caller has already called uploading(). On the executor:
	 * the body may have to be made into JSON first. Network replies change plugin state only
	 * through the client thread (markDirty, fetchPicks, retryLater).
	 */
	private void sendNow(Upload u, boolean manual)
	{
		// Links reset or data deleted since this upload was made (a retry, or the one kept for
		// logging out): its key no longer belongs to the account, and sending it would bring the
		// old profile back under links that were meant to stop working.
		if (u.profileKey != null && !u.key.equals(keys.stored(u.profileKey)))
		{
			inFlight = false;
			// uploading() has put "Uploading..." on the panel; this upload will never be answered.
			panel.setStatus("Your links changed, so that upload was skipped. The next update uses the new links.", true);
			return;
		}
		Request request;
		try
		{
			request = api.putProfile(u);
		}
		catch (IllegalArgumentException ex)
		{
			inFlight = false;
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		int s = session;
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				inFlight = false;
				serviceFailed(0, true);
				// Name the address: the service not running yet is the usual cause.
				panel.setStatus("Couldn't reach the upload server (" + settings.serverUrl() + "). Your profile is saved on this PC; the upload is queued and will retry on its own.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				inFlight = false;
				try (Response r = response)
				{
					if (r.code() == 429)
					{
						String header = r.header("Retry-After");
						if (r.body() != null && UploadWire.NEW_PROFILES.equals(api.parse(r.body().string()).get("reason")))
						{
							tooManyNewPlayers(UploadWire.newProfileWaitSeconds(header));
							return;
						}
						int wait = UploadWire.retryAfterSeconds(header);
						// The service's own "too soon" (uploads 30 s apart) says to come back within the
						// half minute: this one goes then. Anything else (Cloudflare's own limit, a daily
						// allowance used up, the per-address limit) is the service being busy: wait it
						// out with backoff instead of asking every few seconds.
						if (header != null && wait <= UploadWire.TOO_SOON_MAX_SECONDS)
						{
							if (s == session)
							{
								retryLater(u, wait);
							}
							panel.setStatus("Uploaded a moment ago, so your latest progress follows in " + wait + " s.", true);
							return;
						}
						serviceFailed(header == null ? 0 : wait * 1000L, true);
						panel.setStatus("The upload service is busy. Your upload is queued and will retry on its own.", false);
						return;
					}
					String text = r.body() == null ? "" : r.body().string();
					Map<?, ?> reply = api.parse(text);
					if (r.isSuccessful())
					{
						serviceOk();
						Object note = reply.get("note");
						boolean isPublic = Boolean.TRUE.equals(reply.get("public"));
						panel.setStatus(note instanceof String ? (String) note
							: "Uploaded at " + UploadService.now() + (isPublic ? " (public)." : " (private: only your link can see it)."), note == null);
						// The reply says when the website last saved its suggestions: they are asked for
						// again only if that changed (the panel's Sync button always asks).
						Object at = reply.get("picksAt");
						boolean picksChanged = manual || !(at instanceof Number) || ((Number) at).longValue() != knownPicksAt;
						if (s == session)
						{
							// Unless the player left meanwhile, or another account logged in.
							boolean league = LeagueInfo.isLeague(u.snap);
							if ((u.hiscore || league) && config.hiscore() && settings.autoUpload() && Objects.equals(u.profileKey, keys.profileKey()))
							{
								panel.setHiscore(true, league ? HiscoreText.LEAGUE : HiscoreText.line(reply));
							}
							if (picksChanged)
							{
								clientThread.invokeLater(UploadService.this::fetchPicks);
							}
						}
					}
					else
					{
						Object err = reply.get("error");
						String what = "Upload failed: " + (err instanceof String ? err : "server error " + r.code());
						if (r.code() >= 500)
						{
							serviceFailed(0, true);
							panel.setStatus(what + ". Your upload is queued and will retry on its own.", false);
						}
						else
						{
							panel.setStatus(what, false);
						}
					}
				}
				catch (IOException ex)
				{
					serviceFailed(0, true);
					panel.setStatus("Upload failed while reading the server's reply. It is queued and will retry on its own.", false);
				}
			}
		});
	}

	/** Fetch the suggestions the website last saved for this account. Client thread. */
	void fetchPicks()
	{
		lastPicksFetchAt = clock.getAsLong();
		String key = settings.autoUpload() ? keys.get(false) : null;
		// While links are being reset or the data deleted, the old id is on its way out: a 404
		// for it would empty the panel for nothing.
		if (key == null || linksChanging || keys.pending(keys.profileKey()) != null)
		{
			return;
		}
		Request request;
		try
		{
			request = api.getPicks(key);
		}
		catch (IllegalArgumentException ex)
		{
			return;
		}
		int s = session;
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				// Keep showing the last list; the status line already reports upload problems.
				serviceFailed(0, false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try (Response r = response)
				{
					// A reply for a stopped plugin, another account or links reset since: not ours.
					if (s != session || linksChanging || !key.equals(keys.get(false)))
					{
						return;
					}
					if (r.code() == 404)
					{
						serviceOk();
						knownPicksAt = 0;
						panel.setPicks(null, 0); // nothing uploaded yet
						return;
					}
					if (!r.isSuccessful() || r.body() == null)
					{
						if (r.code() == 429 || r.code() >= 500)
						{
							String header = r.header("Retry-After");
							serviceFailed(header == null ? 0 : UploadWire.retryAfterSeconds(header) * 1000L, false);
						}
						return;
					}
					serviceOk();
					Picks.Reply reply = gson.fromJson(r.body().string(), Picks.Reply.class);
					if (reply != null)
					{
						knownPicksAt = reply.picksAt == null ? 0 : reply.picksAt;
						panel.setPicks(reply.picks, reply.picksAt == null ? 0 : reply.picksAt);
						List<CompletionTracker.Item> watch = CompletionTracker.watchList(reply);
						List<Map<String, Object>> goals = reply.goals;
						clientThread.invokeLater(() -> alerts.watch(goals, watch));
					}
				}
				catch (IOException | RuntimeException ex)
				{
					log.debug("OSRS TaskMaster: couldn't read picks", ex);
				}
			}
		});
	}

	/**
	 * The panel's Sync button: refresh the profile and upload it now (the upload then fetches the
	 * website's latest list), so finished tasks drop off. Not logged in: just fetch the list.
	 * (It used to sit next to an Upload now button that did the same.)
	 */
	void syncPicks()
	{
		if (!settings.manualSyncAllowed())
		{
			return; // the button isn't there in a released plugin; nothing else may call this
		}
		// Each click costs the service a request (and a database write), so it works at most
		// every 30 seconds. The automatic updates are not held up by it.
		long now = clock.getAsLong();
		long left = lastManualSyncAt + MANUAL_SYNC_COOLDOWN_MS - now;
		if (left > 0)
		{
			panel.setStatus("Synced a moment ago. Try again in " + ((left + 999) / 1000) + " s.", true);
			return;
		}
		lastManualSyncAt = now;
		if (reader.settle.settled() && settings.autoUpload())
		{
			sync(true);
			return;
		}
		// Logged in, but the game is still sending progress after a login or hop: say why nothing
		// was uploaded, and show the website's current list meanwhile.
		if (settings.autoUpload() && client.getGameState() == GameState.LOGGED_IN)
		{
			panel.setStatus(reader.notReadyText(), false);
		}
		fetchPicks();
	}

	/**
	 * Uploaded data deleted, Automatic upload switched off or the server changed: the goals,
	 * suggestions and route from the server no longer apply. Slayer alerts stay (they need no
	 * upload). Client thread.
	 */
	void forgetUploadedState()
	{
		alerts.forgetGoals();
		panel.setPicks(null, 0);
		pending = null;
		retry = null;
	}
}
